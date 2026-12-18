import { join } from 'node:path';
import { Readable } from 'node:stream';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount, sessionPath } from '@metro-labs/core/session-paths';
import { transientFailure } from './client.js';
import { ChunkFetch, type FetchFiles, type Wanted } from './fetch.js';
import type { KnownFile } from './mirror.js';
import { tailChunk, trimMain, TRIM_WITHIN_MS, type TrimDeps } from './trim.js';

const RETRY_FIRST_MS = 2_000;
const RETRY_LONGEST_MS = 30_000;

export interface StageDeps extends TrimDeps {
  ledgerPath: () => string;
  files: (session: string) => Promise<KnownFile[]>;
  fetch: FetchFiles;
  ledger: () => Promise<Record<string, unknown> | null>;
  exists: (path: string) => Promise<boolean>;
  present: (session: string) => Promise<(path: string) => Promise<boolean>>;
  readText: (path: string) => string;
  writeFile: (path: string, source: Readable, size: number) => Promise<void>;
  writeText: (path: string, text: string) => void;
  later: (session: string, wanted: StageWant[], keep: boolean) => void;
  wait: (ms: number) => Promise<void>;
}

export interface Staged {
  files: number;
  bytes: number;
  incomplete: number;
  later: number;
}

interface Main {
  deadline: number;
}

export interface StageWant extends Wanted {
  main: boolean;
}

interface Listed {
  now: StageWant[];
  later: StageWant[];
  incomplete: number;
}

const EMPTY: Staged = { files: 0, bytes: 0, incomplete: 0, later: 0 };

function record(deps: StageDeps, file: KnownFile, from: number): void {
  const head = new Map(file.chunks).get(from);
  if (from === 0 || head === undefined) deps.offsets.drop(file.path);
  else deps.offsets.set(file.path, { chunk: from, head, bytes: Math.min(CHUNK, file.size - from * CHUNK) });
}

async function stageFile(deps: StageDeps, fetching: ChunkFetch<StageWant>, index: number): Promise<number | 'incomplete' | null> {
  const want = fetching.wanted[index];
  const path = want === undefined ? '' : join(deps.root(), want.file.path);
  if (want === undefined || (await deps.exists(path))) return null;
  const { file, from } = want;
  const size = file.size - from * CHUNK;
  if (want.main) record(deps, file, from);
  try {
    await deps.writeFile(path, Readable.from(fetching.chunks(index)), size);
    return size;
  } catch (err) {
    if (from > 0 && !(await deps.exists(path))) deps.offsets.drop(file.path);
    if (fetching.incomplete.has(file.path)) return 'incomplete';
    if (await deps.exists(path)) return null;
    throw err;
  }
}

export async function fetchWanted(deps: StageDeps, wanted: StageWant[]): Promise<Staged> {
  const staged: Staged = { ...EMPTY };
  const fetching = new ChunkFetch(deps.fetch, wanted);
  for (let index = 0; index < wanted.length; index += 1) {
    const done = await stageFile(deps, fetching, index);
    if (done === 'incomplete') staged.incomplete += 1;
    else if (done !== null) {
      staged.files += 1;
      staged.bytes += done;
    }
  }
  return staged;
}

async function wantOf(deps: StageDeps, here: (path: string) => Promise<boolean>, file: KnownFile, main: Main | null): Promise<StageWant | 'incomplete' | null> {
  if (file.deleted || file.size === 0) return null;
  const top = sessionPath(file.path)?.kind === 'top' ? main : null;
  if (await here(join(deps.root(), file.path))) {
    if (top !== null) await trimMain(deps, file, top.deadline);
    return null;
  }
  if (file.chunks.length !== chunkCount(file.size)) return 'incomplete';
  return { file, from: top === null ? 0 : tailChunk(file), main: top !== null };
}

const rank = (path: string): number => (path.endsWith('.meta.json') ? 0 : sessionPath(path)?.kind === 'worker' ? 1 : 2);

async function listed(deps: StageDeps, session: string, main: Main | null): Promise<Listed> {
  const found: Listed = { now: [], later: [], incomplete: 0 };
  const files = await deps.files(session);
  const here = await deps.present(session);
  for (const file of files) {
    const want = await wantOf(deps, here, file, main);
    if (want === 'incomplete') found.incomplete += 1;
    else if (want !== null) (sessionPath(want.file.path)?.kind === 'top' ? found.now : found.later).push(want);
  }
  found.later.sort((a, b) => rank(a.file.path) - rank(b.file.path));
  return found;
}

async function retried<T>(deps: StageDeps, deadline: number, work: () => Promise<T>): Promise<T> {
  for (let failures = 0; ; failures += 1) {
    try {
      return await work();
    } catch (err) {
      const pause = Math.min(RETRY_FIRST_MS * 2 ** failures, RETRY_LONGEST_MS);
      if (!transientFailure(err) || deps.now() + pause > deadline) throw err;
      log.warn({ err: errMsg(err), failures: failures + 1, waitMs: pause }, 'sessions: Metro could not give a session before it runs, trying again');
      await deps.wait(pause);
    }
  }
}

export async function stageSession(deps: StageDeps, session: string, main: Main | null = null): Promise<Staged> {
  const deadline = main?.deadline ?? deps.now() + TRIM_WITHIN_MS;
  const found = await retried(deps, deadline, () => listed(deps, session, main));
  const staged = await retried(deps, deadline, () => fetchWanted(deps, found.now));
  staged.incomplete += found.incomplete;
  staged.later = found.later.length;
  deps.later(session, found.later, main !== null);
  if (staged.files > 0 || staged.incomplete > 0 || staged.later > 0) log.info({ ...staged }, 'sessions: a session was fetched from Metro before it runs, its other files follow while it runs');
  return staged;
}

function mainSessionIn(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) && typeof value.sessionId === 'string' ? value.sessionId : null;
  } catch {
    return null;
  }
}

export async function stageLedger(deps: StageDeps): Promise<string | null> {
  const path = deps.ledgerPath();
  if (await deps.exists(path)) return mainSessionIn(deps.readText(path));
  const ledger = await deps.ledger();
  if (ledger === null) return null;
  const text = `${JSON.stringify(ledger, null, 2)}\n`;
  deps.writeText(path, text);
  log.info({}, "sessions: the runner's state was restored from Metro");
  return mainSessionIn(text);
}

export async function stageMain(deps: StageDeps): Promise<Staged> {
  const deadline = deps.now() + TRIM_WITHIN_MS;
  const main = await retried(deps, deadline, () => stageLedger(deps));
  return main === null ? { ...EMPTY } : deps.offsets.hold(() => stageSession(deps, main, { deadline }));
}
