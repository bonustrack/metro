import { join } from 'node:path';
import { Readable } from 'node:stream';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount, sessionPath } from '@metro-labs/core/session-paths';
import { ChunkFetch, type FetchFiles, type Wanted } from './fetch.js';
import type { KnownFile } from './mirror.js';
import { tailChunk, trimMain, TRIM_WITHIN_MS, type TrimDeps } from './trim.js';

export interface StageDeps extends TrimDeps {
  ledgerPath: () => string;
  files: (session: string) => Promise<KnownFile[]>;
  fetch: FetchFiles;
  ledger: () => Promise<Record<string, unknown> | null>;
  exists: (path: string) => boolean;
  readText: (path: string) => string;
  writeFile: (path: string, source: Readable, size: number) => Promise<void>;
  writeText: (path: string, text: string) => void;
}

export interface Staged {
  files: number;
  bytes: number;
  incomplete: number;
}

interface Main {
  deadline: number;
}

interface StageWant extends Wanted {
  main: boolean;
}

const EMPTY: Staged = { files: 0, bytes: 0, incomplete: 0 };

function record(deps: StageDeps, file: KnownFile, from: number): void {
  const head = new Map(file.chunks).get(from);
  if (from === 0 || head === undefined) deps.offsets.drop(file.path);
  else deps.offsets.set(file.path, { chunk: from, head, bytes: Math.min(CHUNK, file.size - from * CHUNK) });
}

async function stageFile(deps: StageDeps, fetching: ChunkFetch<StageWant>, index: number): Promise<number | 'incomplete' | null> {
  const want = fetching.wanted[index];
  if (want === undefined) return null;
  const { file, from } = want;
  const path = join(deps.root(), file.path);
  const size = file.size - from * CHUNK;
  if (want.main) record(deps, file, from);
  try {
    await deps.writeFile(path, Readable.from(fetching.chunks(index)), size);
    return size;
  } catch (err) {
    if (from > 0 && !deps.exists(path)) deps.offsets.drop(file.path);
    if (fetching.incomplete.has(file.path)) return 'incomplete';
    if (deps.exists(path)) return null;
    throw err;
  }
}

async function wantOf(deps: StageDeps, file: KnownFile, main: Main | null): Promise<StageWant | 'incomplete' | null> {
  if (file.deleted || file.size === 0) return null;
  const top = sessionPath(file.path)?.kind === 'top' ? main : null;
  if (deps.exists(join(deps.root(), file.path))) {
    if (top !== null) await trimMain(deps, file, top.deadline);
    return null;
  }
  if (file.chunks.length !== chunkCount(file.size)) return 'incomplete';
  return { file, from: top === null ? 0 : tailChunk(file), main: top !== null };
}

export async function stageSession(deps: StageDeps, session: string, main: Main | null = null): Promise<Staged> {
  const staged: Staged = { ...EMPTY };
  const wanted: StageWant[] = [];
  for (const file of await deps.files(session)) {
    const want = await wantOf(deps, file, main);
    if (want === 'incomplete') staged.incomplete += 1;
    else if (want !== null) wanted.push(want);
  }
  const fetching = new ChunkFetch(deps.fetch, wanted);
  for (let index = 0; index < wanted.length; index += 1) {
    const done = await stageFile(deps, fetching, index);
    if (done === 'incomplete') staged.incomplete += 1;
    else if (done !== null) {
      staged.files += 1;
      staged.bytes += done;
    }
  }
  if (staged.files > 0 || staged.incomplete > 0) log.info({ ...staged }, 'sessions: a session was fetched from Metro before it runs');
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
  if (deps.exists(path)) return mainSessionIn(deps.readText(path));
  const ledger = await deps.ledger();
  if (ledger === null) return null;
  const text = `${JSON.stringify(ledger, null, 2)}\n`;
  deps.writeText(path, text);
  log.info({}, "sessions: the runner's state was restored from Metro");
  return mainSessionIn(text);
}

export async function stageMain(deps: StageDeps): Promise<Staged> {
  const deadline = deps.now() + TRIM_WITHIN_MS;
  const main = await stageLedger(deps);
  return main === null ? { ...EMPTY } : deps.offsets.hold(() => stageSession(deps, main, { deadline }));
}
