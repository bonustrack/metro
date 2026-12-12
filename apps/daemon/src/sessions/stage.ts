import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { chunkCount } from '@metro-labs/core/session-paths';
import type { KnownFile } from './mirror.js';

export interface StageDeps {
  root: () => string;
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

async function* verifiedChunks(deps: StageDeps, file: KnownFile, fetching: Fetching): AsyncGenerator<Buffer> {
  const hashes = new Map(file.chunks);
  const count = chunkCount(file.size);
  for (let next = 0; next < count; ) {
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

async function stageFile(deps: StageDeps, file: KnownFile): Promise<'staged' | 'incomplete'> {
  if (file.chunks.length !== chunkCount(file.size)) return 'incomplete';
  const fetching: Fetching = { incomplete: false };
  try {
    await deps.writeFile(join(deps.root(), file.path), Readable.from(verifiedChunks(deps, file, fetching)));
    return 'staged';
  } catch (err) {
    if (fetching.incomplete) return 'incomplete';
    throw err;
  }
}

export async function stageSession(deps: StageDeps, session: string): Promise<Staged> {
  const staged: Staged = { files: 0, bytes: 0, incomplete: 0 };
  for (const file of await deps.files(session)) {
    if (file.deleted || file.size === 0 || deps.exists(join(deps.root(), file.path))) continue;
    if ((await stageFile(deps, file)) === 'incomplete') {
      staged.incomplete += 1;
      continue;
    }
    staged.files += 1;
    staged.bytes += file.size;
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
  const main = await stageLedger(deps);
  return main === null ? { files: 0, bytes: 0, incomplete: 0 } : stageSession(deps, main);
}
