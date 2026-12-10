import { errMsg, log } from '@metro-labs/core/log';
import type { Database } from '@metro-labs/connectors/db/database';
import { memorySetUp } from '@metro-labs/connectors/db/memory';
import { memoryReadDay, recordMemoryReads, type MemoryReadCount } from '@metro-labs/connectors/db/memory-reads';
import type { MemoryDeps } from '@metro-labs/connectors/memory-model';
import { memoryKeys, type MemoryKeys } from '@metro-labs/connectors/memory-seal';
import { MemoryCache, type CacheLimits } from './memory-cache.js';
import { quietWrites } from './quiet-writes.js';

export type MemoryUseKind = 'read' | 'write';

export interface MemoryRates {
  read: number;
  write: number;
}

interface RateWindow extends MemoryRates {
  start: number;
}

const RATES: MemoryRates = { read: 600, write: 120 };
const WINDOW_MS = 60_000;
const WINDOWS_MAX = 10_000;
const COUNTS_FLUSH_AT = 5_000;
const SET_UP_HELD_MS = 5 * 60_000;
const SET_UP_MAX = 10_000;
const UPKEEP_MS = 60_000;

export interface MemoryOptions {
  rates?: MemoryRates;
  cache?: CacheLimits;
}

export class MemoryReadCounts {
  private counts = new Map<string, MemoryReadCount>();
  private readonly write = quietWrites({ table: 'memory_reads', plural: 'memory reads', one: 'memory reads' });

  constructor(
    private readonly db: () => Database,
    private readonly now: () => number,
  ) {}

  note(owner: string, agent: string, note: string): void {
    this.add(owner, agent, null, note);
  }

  personNote(owner: string, user: string, note: string): void {
    this.add(owner, null, user, note);
  }

  private add(owner: string, agent: string | null, user: string | null, note: string): void {
    const at = this.now();
    const day = memoryReadDay(at);
    const key = `${owner}\n${agent ?? ''}\n${user ?? ''}\n${note}\n${day}`;
    const held = this.counts.get(key);
    this.counts.set(key, held === undefined ? { owner, agent, user, note, day, reads: 1, at } : { ...held, reads: held.reads + 1, at });
    if (this.counts.size >= COUNTS_FLUSH_AT) this.flush();
  }

  flush(): void {
    if (this.counts.size === 0) return;
    const rows = [...this.counts.values()];
    this.counts = new Map();
    this.write(async () => {
      await recordMemoryReads(this.db(), rows);
    });
  }
}

class MemoryRate {
  private readonly windows = new Map<string, RateWindow>();

  constructor(
    private readonly now: () => number,
    private readonly rates: MemoryRates,
  ) {}

  take(agent: string, kind: MemoryUseKind): boolean {
    const window = this.windowOf(agent);
    if (window[kind] >= this.rates[kind]) return false;
    window[kind] += 1;
    return true;
  }

  limit(kind: MemoryUseKind): number {
    return this.rates[kind];
  }

  private windowOf(agent: string): RateWindow {
    const now = this.now();
    const held = this.windows.get(agent);
    if (held !== undefined && now - held.start < WINDOW_MS) return held;
    if (this.windows.size >= WINDOWS_MAX) this.forget(now);
    const fresh: RateWindow = { start: now, read: 0, write: 0 };
    this.windows.set(agent, fresh);
    return fresh;
  }

  private forget(now: number): void {
    for (const [agent, window] of this.windows) if (now - window.start >= WINDOW_MS) this.windows.delete(agent);
    if (this.windows.size >= WINDOWS_MAX) this.windows.clear();
  }
}

export class MemoryService {
  readonly keys: MemoryKeys;
  readonly cache: MemoryCache;
  readonly counts: MemoryReadCounts;
  readonly writes: MemoryDeps;
  private readonly rate: MemoryRate;
  private readonly setUpUntil = new Map<string, number>();
  private readonly searching = new Map<string, Promise<void>>();

  constructor(
    readonly db: () => Database,
    key: Buffer,
    readonly now: () => number,
    options: MemoryOptions = {},
  ) {
    this.keys = memoryKeys(key);
    this.cache = new MemoryCache(db, this.keys, now, options.cache);
    this.counts = new MemoryReadCounts(db, now);
    this.writes = { db, seal: () => key, now };
    this.rate = new MemoryRate(now, options.rates ?? RATES);
  }

  take(agent: string, kind: MemoryUseKind): boolean {
    return this.rate.take(agent, kind);
  }

  limit(kind: MemoryUseKind): number {
    return this.rate.limit(kind);
  }

  async isSetUp(owner: string, agent: string): Promise<boolean> {
    const key = `${owner}\n${agent}`;
    const now = this.now();
    if ((this.setUpUntil.get(key) ?? 0) > now) return true;
    const setUp = await memorySetUp(this.db(), owner, agent);
    if (!setUp) return false;
    if (this.setUpUntil.size >= SET_UP_MAX) this.setUpUntil.clear();
    this.setUpUntil.set(key, now + SET_UP_HELD_MS);
    return true;
  }

  oneAtATime<T>(owner: string, agent: string, work: () => Promise<T>): Promise<T> {
    const key = `${owner}\n${agent}`;
    const before = this.searching.get(key) ?? Promise.resolve();
    const result = before.then(work);
    const tail = result.then(() => undefined, () => undefined);
    this.searching.set(key, tail);
    tail
      .then(() => {
        if (this.searching.get(key) === tail) this.searching.delete(key);
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'mcp: a memory search queue could not be cleared');
      });
    return result;
  }

  upkeep(): void {
    this.counts.flush();
    this.cache.sweep();
  }
}

export function startMemoryUpkeep(memory: MemoryService, everyMs = UPKEEP_MS): () => void {
  const timer = setInterval(() => {
    memory.upkeep();
  }, everyMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
