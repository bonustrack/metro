import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { SESSION_CHUNK_BYTES as CHUNK } from '@metro-labs/core/session-paths';
import { rateLimited, transientFailure } from './client.js';
import type { FetchFiles } from './fetch.js';
import { fetchWanted, type StageDeps, type StageWant } from './stage.js';

const PACE_MS = 2_000;
const BATCH_BYTES = 5 * 1024 * 1024;
const BATCH_FILES = 256;
const RETRY_FIRST_MS = 10_000;
const RETRY_LONGEST_MS = 5 * 60_000;
const RETRIES_MAX = 8;
const NEED_WAIT_MS = 5 * 60_000;
const DONE_MAX = 1_000;

export type Need = { worker: string } | { path: string };

export interface BackfillOptions {
  inUse: () => readonly string[];
  paceMs?: number;
  wait?: (ms: number) => Promise<void>;
  after?: (ms: number, wake: () => void) => void;
  now?: () => number;
}

interface Queue {
  deps: StageDeps;
  items: StageWant[];
  keep: boolean;
  failures: number;
  retryAt: number;
  files: number;
  bytes: number;
  incomplete: number;
  dropped: number;
}

type Match = (path: string) => boolean;

interface Waiter {
  session: string;
  match: Match;
  done: (ready: boolean) => void;
}

interface Batch {
  session: string;
  queue: Queue;
  wanted: StageWant[];
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

const timer = (ms: number, wake: () => void): void => {
  setTimeout(wake, ms).unref();
};

const backoff = (failures: number): number => Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_LONGEST_MS);

const workerFiles = (session: string, worker: string): string[] => [`${session}/subagents/agent-${worker}.jsonl`, `${session}/subagents/agent-${worker}.meta.json`];

function takeBatch(queue: Queue): StageWant[] {
  const wanted: StageWant[] = [];
  let bytes = 0;
  for (let want = queue.items[0]; want !== undefined && wanted.length < BATCH_FILES; want = queue.items[0]) {
    const size = want.file.size - want.from * CHUNK;
    if (wanted.length > 0 && bytes + size > BATCH_BYTES) break;
    queue.items.shift();
    wanted.push(want);
    bytes += size;
  }
  return wanted;
}

async function absent(deps: StageDeps, wanted: StageWant[]): Promise<StageWant[]> {
  const missing: StageWant[] = [];
  for (const want of wanted) if (!(await deps.exists(join(deps.root(), want.file.path)))) missing.push(want);
  return missing;
}

export class Backfill {
  private readonly queues = new Map<string, Queue>();
  private readonly done = new Set<string>();
  private readonly waiters = new Set<Waiter>();
  private flying: { session: string; paths: ReadonlySet<string> } | null = null;
  private running = false;
  private stopped = false;
  private lastAsk = 0;
  private busy = 0;
  private pausedUntil = 0;
  private wakeAt: number | null = null;

  constructor(private readonly options: BackfillOptions) {}

  add(session: string, deps: StageDeps, wanted: readonly StageWant[], keep: boolean): void {
    if (this.stopped) return;
    const queue = this.queues.get(session);
    const seen = new Set([...(queue?.items.map((want) => want.file.path) ?? []), ...(this.flying?.session === session ? this.flying.paths : [])]);
    const fresh = wanted.filter((want) => !seen.has(want.file.path));
    if (queue === undefined && fresh.length === 0) {
      this.remember(session);
      return;
    }
    this.done.delete(session);
    if (queue === undefined) this.queues.set(session, { deps, items: fresh, keep, failures: 0, retryAt: 0, files: 0, bytes: 0, incomplete: 0, dropped: 0 });
    else Object.assign(queue, { deps, items: [...queue.items, ...fresh], keep: queue.keep || keep });
    this.run();
  }

  knows(session: string): boolean {
    return this.done.has(session) || this.queues.has(session) || this.flying?.session === session;
  }

  live(session: string): boolean {
    return this.options.inUse().includes(session);
  }

  pending(session: string, match: Match): boolean {
    return (this.queues.get(session)?.items.some((want) => match(want.file.path)) ?? false) || (this.flying?.session === session && [...this.flying.paths].some(match));
  }

  need(session: string, need: Need, timeoutMs = NEED_WAIT_MS): Promise<boolean> {
    const own = 'path' in need ? [need.path] : workerFiles(session, need.worker);
    const match: Match = (path) => own.includes(path);
    if (!this.pending(session, match)) return Promise.resolve(true);
    this.first(session, match);
    return new Promise((resolve) => {
      const waiting = setTimeout(() => {
        waiter.done(false);
      }, timeoutMs);
      waiting.unref();
      const waiter: Waiter = {
        session,
        match,
        done: (ready) => {
          clearTimeout(waiting);
          this.waiters.delete(waiter);
          resolve(ready);
        },
      };
      this.waiters.add(waiter);
    });
  }

  stop(): void {
    this.stopped = true;
    this.queues.clear();
    for (const waiter of [...this.waiters]) waiter.done(false);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private remember(session: string): void {
    this.done.delete(session);
    this.done.add(session);
    for (const oldest of this.done) {
      if (this.done.size <= DONE_MAX) break;
      this.done.delete(oldest);
    }
  }

  private first(session: string, match: Match): void {
    const queue = this.queues.get(session);
    if (queue === undefined) return;
    queue.items = [...queue.items.filter((want) => match(want.file.path)), ...queue.items.filter((want) => !match(want.file.path))];
    const others = [...this.queues].filter(([id]) => id !== session);
    this.queues.clear();
    this.queues.set(session, queue);
    for (const [id, other] of others) this.queues.set(id, other);
  }

  private run(): void {
    if (this.running || this.stopped) return;
    this.running = true;
    this.drain().catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, "sessions: fetching a session's other files from Metro stopped");
    });
  }

  private async drain(): Promise<void> {
    try {
      for (let next = this.next(); next !== null; next = this.next()) {
        if (typeof next === 'number') {
          this.wake(next);
          return;
        }
        await this.fetch(next);
      }
    } finally {
      this.running = false;
      this.settle();
    }
  }

  private next(): Batch | number | null {
    const now = this.now();
    if (this.pausedUntil > now && this.queues.size > 0) return this.pausedUntil;
    const live = new Set(this.options.inUse());
    let soonest: number | null = null;
    for (const [session, queue] of this.queues) {
      if (!queue.keep && !live.has(session)) this.finish(session, queue);
      else if (queue.retryAt > now) soonest = Math.min(soonest ?? queue.retryAt, queue.retryAt);
      else {
        const wanted = takeBatch(queue);
        if (wanted.length > 0) return { session, queue, wanted };
        this.finish(session, queue);
      }
    }
    return soonest;
  }

  private wake(at: number): void {
    if (this.wakeAt !== null && this.wakeAt <= at) return;
    this.wakeAt = at;
    (this.options.after ?? timer)(Math.max(0, at - this.now()), () => {
      if (this.wakeAt === at) this.wakeAt = null;
      this.run();
    });
  }

  private finish(session: string, queue: Queue): void {
    this.queues.delete(session);
    const left = queue.items.length + queue.dropped;
    if (left === 0) this.remember(session);
    if (queue.files > 0 || queue.incomplete > 0 || left > 0) log.info({ files: queue.files, bytes: queue.bytes, incomplete: queue.incomplete, left }, left === 0 ? "sessions: a running session's other files were fetched from Metro" : 'sessions: a session stopped before its other files were fetched from Metro, so the rest waits for its next run');
    this.settle();
  }

  private async fetch(batch: Batch): Promise<void> {
    const { queue } = batch;
    this.flying = { session: batch.session, paths: new Set(batch.wanted.map((want) => want.file.path)) };
    try {
      const staged = await fetchWanted({ ...queue.deps, fetch: this.paced(queue.deps.fetch) }, await absent(queue.deps, batch.wanted));
      this.busy = 0;
      Object.assign(queue, { failures: 0, files: queue.files + staged.files, bytes: queue.bytes + staged.bytes, incomplete: queue.incomplete + staged.incomplete });
    } catch (err) {
      this.failed(batch, err);
    } finally {
      this.flying = null;
      this.settle();
    }
  }

  private failed(batch: Batch, err: unknown): void {
    const { queue } = batch;
    if (rateLimited(err)) {
      this.busy += 1;
      queue.items.unshift(...batch.wanted);
      this.pausedUntil = this.now() + backoff(this.busy);
      log.warn({ err: errMsg(err), waitMs: backoff(this.busy) }, 'sessions: Metro asked this server to slow down, so fetching session files pauses');
      return;
    }
    queue.failures += 1;
    if (!transientFailure(err) || queue.failures > RETRIES_MAX) {
      log.warn({ err: errMsg(err), files: batch.wanted.length, failures: queue.failures }, "sessions: some of a session's other files could not be fetched from Metro, so they wait for its next run");
      queue.dropped += batch.wanted.length;
      queue.failures = 0;
      return;
    }
    queue.items.push(...batch.wanted);
    queue.retryAt = this.now() + backoff(queue.failures);
    log.warn({ err: errMsg(err), failures: queue.failures, waitMs: backoff(queue.failures) }, "sessions: Metro could not give a session's other files, trying again");
  }

  private paced(fetch: FetchFiles): FetchFiles {
    return async (asks) => {
      const wait = this.lastAsk + (this.options.paceMs ?? PACE_MS) - this.now();
      if (wait > 0) await (this.options.wait ?? sleep)(wait);
      this.lastAsk = this.now();
      return fetch(asks);
    };
  }

  private settle(): void {
    for (const waiter of [...this.waiters]) if (!this.pending(waiter.session, waiter.match)) waiter.done(true);
  }
}
