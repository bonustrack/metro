import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount, sessionPath } from '@metro-labs/core/session-paths';
import { shifted, type KnownFile, type ListedFile, type OffsetBook } from './mirror.js';

export const QUIET_MS = 10 * 60_000;
const HASHED_PER_PASS = 256 * 1024 * 1024;
const READ_BYTES = 16 * CHUNK;
const PATHS_PER_ASK = 256;

export interface PruneDeps {
  offsets: OffsetBook & { drop: (path: string) => void };
  root: () => string;
  list: () => Promise<ListedFile[]>;
  known: (paths: string[]) => Promise<KnownFile[]>;
  read: (path: string, start: number, length: number) => Promise<Buffer>;
  remove: (paths: string[]) => void;
  removeEmptyDirs: (dirs: string[]) => void;
  inUse: () => ReadonlySet<string>;
  now: () => number;
}

export interface Pruned {
  removed: number;
  bytes: number;
}

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function sameBytes(deps: PruneDeps, file: ListedFile, known: KnownFile): Promise<boolean> {
  const hashes = new Map(known.chunks);
  for (let start = 0; start < file.size; start += READ_BYTES) {
    const length = Math.min(READ_BYTES, file.size - start);
    const bytes = await deps.read(file.path, start, length);
    if (bytes.length !== length) return false;
    for (let at = 0; at < length; at += CHUNK) {
      if (hashes.get((start + at) / CHUNK) !== sha(bytes.subarray(at, at + CHUNK))) return false;
    }
    await pause();
  }
  return true;
}

const holds = (known: KnownFile, file: ListedFile, offset: number): boolean => known.size === offset * CHUNK + file.size && known.chunks.length === chunkCount(known.size);

async function candidates(deps: PruneDeps): Promise<ListedFile[]> {
  const listed = await deps.list();
  const busy = deps.inUse();
  const quietSince = deps.now() - QUIET_MS;
  return listed.filter((file) => {
    const at = sessionPath(file.path);
    return at !== null && !busy.has(at.session) && file.mtimeMs <= quietSince;
  });
}

async function proven(deps: PruneDeps, file: ListedFile, k: KnownFile | undefined, budget: { bytes: number }): Promise<boolean> {
  if (k === undefined) return false;
  if (k.deleted) return true;
  const offset = await deps.offsets.decide(file.path, file.size, (start, length) => deps.read(file.path, start, length));
  if (offset === null || !holds(k, file, offset) || file.size > budget.bytes) return false;
  budget.bytes -= file.size;
  return sameBytes(deps, file, shifted(k, offset));
}

async function provenIn(deps: PruneDeps, files: ListedFile[]): Promise<ListedFile[]> {
  const found: ListedFile[] = [];
  const budget = { bytes: HASHED_PER_PASS };
  for (let i = 0; i < files.length && budget.bytes > 0; i += PATHS_PER_ASK) {
    const batch = files.slice(i, i + PATHS_PER_ASK);
    const known = new Map((await deps.known(batch.map((file) => file.path))).map((file) => [file.path, file]));
    for (const file of batch) if (await proven(deps, file, known.get(file.path), budget)) found.push(file);
  }
  return found;
}

function emptiedDirs(root: string, removed: ListedFile[]): string[] {
  const dirs = new Set<string>();
  for (const file of removed) {
    const parts = file.path.split('/');
    for (let depth = parts.length - 1; depth > 0; depth -= 1) dirs.add(parts.slice(0, depth).join('/'));
  }
  return [...dirs].sort((a, b) => b.split('/').length - a.split('/').length).map((dir) => join(root, dir));
}

export async function prune(deps: PruneDeps): Promise<Pruned> {
  const proven = await provenIn(deps, await candidates(deps));
  if (proven.length === 0) return { removed: 0, bytes: 0 };
  const listed = await deps.list();
  const busy = deps.inUse();
  const now = new Map(listed.map((file) => [file.path, file]));
  const sure = proven.filter((file) => {
    const seen = now.get(file.path);
    return seen?.size === file.size && seen.mtimeMs === file.mtimeMs && !busy.has(sessionPath(file.path)?.session ?? '');
  });
  const root = deps.root();
  deps.remove(sure.map((file) => join(root, file.path)));
  for (const file of sure) deps.offsets.drop(file.path);
  deps.removeEmptyDirs(emptiedDirs(root, sure));
  return { removed: sure.length, bytes: sure.reduce((sum, file) => sum + file.size, 0) };
}
