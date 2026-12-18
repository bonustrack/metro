import { createHash, type Hash } from 'node:crypto';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { errMsg, log } from '@metro-labs/core/log';
import { SESSION_CHUNK_BYTES as CHUNK } from '@metro-labs/core/session-paths';
import type { KnownFile } from './mirror.js';
import type { Head, SessionOffsets } from './offsets.js';

const TAIL_ABOVE = 5 * 1024 * 1024;
export const TRIM_WITHIN_MS = 8 * 60_000;
export const CUT_MIN_CHUNKS = 4;

export interface TrimDeps {
  root: () => string;
  offsets: SessionOffsets;
  stat: (path: string) => { size: number; mtimeMs: number } | null;
  read: (path: string, start: number, length: number) => Promise<Buffer>;
  stream: (path: string) => Readable;
  cut: (path: string, from: number, size: number) => Promise<string>;
  replace: (temp: string, path: string) => void;
  discard: (temp: string) => void;
  now: () => number;
}

interface Plan {
  path: string;
  local: string;
  seen: { size: number; mtimeMs: number };
  from: number;
  to: number;
  drop: number;
}

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const quiet = (deps: TrimDeps, local: string, err: unknown): string => errMsg(err).split(local).join('<file>').split(deps.root()).join('<folder>');

export function tailChunk(file: KnownFile): number {
  if (file.compactAt === null || file.size <= TAIL_ABOVE) return 0;
  return Math.floor(file.compactAt / CHUNK);
}

class ChunkHashes {
  private hash: Hash = createHash('sha256');
  private have = 0;
  private seq = 0;

  constructor(private readonly count: number) {}

  done(): boolean {
    return this.seq >= this.count;
  }

  take(piece: Buffer): { seq: number; sha: string }[] {
    const out: { seq: number; sha: string }[] = [];
    let rest = piece;
    while (rest.length > 0 && !this.done()) {
      const take = Math.min(CHUNK - this.have, rest.length);
      this.hash.update(rest.subarray(0, take));
      this.have += take;
      rest = rest.subarray(take);
      if (this.have < CHUNK) continue;
      out.push({ seq: this.seq, sha: this.hash.digest('hex') });
      this.seq += 1;
      this.have = 0;
      this.hash = createHash('sha256');
    }
    return out;
  }
}

async function planTrim(deps: TrimDeps, file: KnownFile): Promise<Plan | null> {
  const to = tailChunk(file);
  if (to === 0) return null;
  const local = join(deps.root(), file.path);
  const seen = deps.stat(local);
  if (seen === null) return null;
  const from = await deps.offsets.decide(file.path, seen.size, (start, length) => deps.read(local, start, length));
  if (from === null || to <= from) return null;
  const drop = (to - from) * CHUNK;
  return seen.size > drop ? { path: file.path, local, seen, from, to, drop } : null;
}

async function holdsPrefix(deps: TrimDeps, plan: Plan, metro: Map<number, string>, deadline: number): Promise<boolean> {
  const stream = deps.stream(plan.local);
  const hashes = new ChunkHashes(plan.to - plan.from);
  try {
    for await (const piece of stream as AsyncIterable<Buffer>) {
      if (hashes.take(piece).some((hash) => metro.get(plan.from + hash.seq) !== hash.sha)) return false;
      if (hashes.done()) return true;
      if (deps.now() > deadline) return false;
      await pause();
    }
    return false;
  } finally {
    stream.destroy();
  }
}

async function headOf(deps: TrimDeps, plan: Plan): Promise<Head | null> {
  const length = Math.min(CHUNK, plan.seen.size - plan.drop);
  const bytes = await deps.read(plan.local, plan.drop, length);
  return bytes.length === length ? { chunk: plan.to, head: sha(bytes), bytes: length } : null;
}

function unchanged(deps: TrimDeps, plan: Plan): boolean {
  const now = deps.stat(plan.local);
  return now?.size === plan.seen.size && now.mtimeMs === plan.seen.mtimeMs;
}

function swap(deps: TrimDeps, plan: Plan, head: Head, temp: string): void {
  const before = deps.offsets.get(plan.path);
  try {
    deps.offsets.set(plan.path, before === null ? head : { ...head, previous: { chunk: before.chunk, head: before.head, bytes: before.bytes } });
    deps.replace(temp, plan.local);
  } catch (err) {
    deps.discard(temp);
    throw err;
  }
  if (before === null) return;
  try {
    deps.offsets.set(plan.path, head);
  } catch (err) {
    log.warn({ err: quiet(deps, plan.local, err) }, 'sessions: the record of the trimmed main session file still names the cut before it, which only costs a check');
  }
}

async function cutAndSwap(deps: TrimDeps, plan: Plan, deadline: number): Promise<string | null> {
  const head = await headOf(deps, plan);
  if (head === null) return 'changed';
  const temp = await deps.cut(plan.local, plan.drop, plan.seen.size - plan.drop);
  const late = deps.now() > deadline;
  if (late || !unchanged(deps, plan)) {
    deps.discard(temp);
    return late ? 'late' : 'changed';
  }
  swap(deps, plan, head, temp);
  return null;
}

function holdsEvery(metro: Map<number, string>, from: number, to: number): boolean {
  for (let seq = from; seq < to; seq += 1) if (!metro.has(seq)) return false;
  return true;
}

export function cutDue(file: KnownFile, offset: number): number {
  const to = tailChunk(file);
  return to - offset >= CUT_MIN_CHUNKS && holdsEvery(new Map(file.chunks), offset, to) ? to : 0;
}

async function attempt(deps: TrimDeps, file: KnownFile, plan: Plan, deadline: number): Promise<string | null> {
  const metro = new Map(file.chunks);
  if (!holdsEvery(metro, plan.from, plan.to)) return 'not saved yet';
  if (!(await holdsPrefix(deps, plan, metro, deadline))) return deps.now() > deadline ? 'late' : 'different';
  return cutAndSwap(deps, plan, deadline);
}

const KEPT = 'sessions: the main session file was kept as it is on this server';

async function safePlan(deps: TrimDeps, file: KnownFile): Promise<Plan | null> {
  try {
    return await planTrim(deps, file);
  } catch (err) {
    log.warn({ reason: `failed: ${quiet(deps, join(deps.root(), file.path), err)}` }, KEPT);
    return null;
  }
}

export async function trimMain(deps: TrimDeps, file: KnownFile, deadline: number): Promise<boolean> {
  const plan = await safePlan(deps, file);
  if (plan === null) return false;
  const counts = { chunks: plan.to - plan.from, bytes: plan.drop, kept: plan.seen.size - plan.drop };
  const kept = await attempt(deps, file, plan, deadline).catch((err: unknown) => `failed: ${quiet(deps, plan.local, err)}`);
  if (kept === null) log.info(counts, 'sessions: the start of the main session file was removed from this server, Metro holds it byte for byte');
  else log.warn({ ...counts, reason: kept }, KEPT);
  return kept === null;
}
