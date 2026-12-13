import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount, sessionPath } from '@metro-labs/core/session-paths';
import type { KnownFile } from './mirror.js';
import { tailChunk, trimMain, TRIM_WITHIN_MS, type TrimDeps } from './trim.js';

export interface StageDeps extends TrimDeps {
  ledgerPath: () => string;
  files: (session: string) => Promise<KnownFile[]>;
  chunks: (path: string, from: number) => Promise<{ seq: number; data: Buffer }[]>;
  ledger: () => Promise<Record<string, unknown> | null>;
  exists: (path: string) => boolean;
  readText: (path: string) => string;
  writeFile: (path: string, source: Readable) => Promise<void>;
  writeText: (path: string, text: string) => void;
}

export interface Staged {
  files: number;
  bytes: number;
  incomplete: number;
}

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

interface Fetching {
  incomplete: boolean;
}

interface Main {
  deadline: number;
}

const EMPTY: Staged = { files: 0, bytes: 0, incomplete: 0 };

async function* verifiedChunks(deps: StageDeps, file: KnownFile, fetching: Fetching, from: number): AsyncGenerator<Buffer> {
  const hashes = new Map(file.chunks);
  const count = chunkCount(file.size);
  for (let next = from; next < count; ) {
    const got = await deps.chunks(file.path, next);
    for (const chunk of got) {
      if (chunk.seq !== next || hashes.get(chunk.seq) !== sha(chunk.data)) break;
      next += 1;
      yield chunk.data;
    }
    if (next < count && (got.length === 0 || got.at(-1)?.seq !== next - 1)) {
      fetching.incomplete = true;
      throw new Error('a chunk in Metro is missing or does not match its hash');
    }
  }
}

function record(deps: StageDeps, file: KnownFile, from: number): void {
  const head = new Map(file.chunks).get(from);
  if (from === 0 || head === undefined) deps.offsets.drop(file.path);
  else deps.offsets.set(file.path, { chunk: from, head, bytes: Math.min(CHUNK, file.size - from * CHUNK) });
}

async function stageFile(deps: StageDeps, file: KnownFile, from: number, main: boolean): Promise<'staged' | 'incomplete'> {
  if (file.chunks.length !== chunkCount(file.size)) return 'incomplete';
  if (main) record(deps, file, from);
  const fetching: Fetching = { incomplete: false };
  try {
    await deps.writeFile(join(deps.root(), file.path), Readable.from(verifiedChunks(deps, file, fetching, from)));
    return 'staged';
  } catch (err) {
    if (from > 0 && !deps.exists(join(deps.root(), file.path))) deps.offsets.drop(file.path);
    if (fetching.incomplete) return 'incomplete';
    throw err;
  }
}

async function stageOne(deps: StageDeps, file: KnownFile, main: Main | null): Promise<number | 'incomplete' | null> {
  if (file.deleted || file.size === 0) return null;
  const top = sessionPath(file.path)?.kind === 'top' ? main : null;
  if (deps.exists(join(deps.root(), file.path))) {
    if (top !== null) await trimMain(deps, file, top.deadline);
    return null;
  }
  const from = top === null ? 0 : tailChunk(file);
  return (await stageFile(deps, file, from, top !== null)) === 'incomplete' ? 'incomplete' : file.size - from * CHUNK;
}

export async function stageSession(deps: StageDeps, session: string, main: Main | null = null): Promise<Staged> {
  const staged: Staged = { ...EMPTY };
  for (const file of await deps.files(session)) {
    const done = await stageOne(deps, file, main);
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
