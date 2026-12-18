import type { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Database } from '@metro-labs/connectors/db/database';
import * as schema from '@metro-labs/connectors/db/schema';

const ROUND_TRIP_MS = 25;
const SETTLE_MS = 300;

interface Span {
  start: number;
  end: number;
}

type Query = PGlite['query'];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function deepest(spans: Span[]): number {
  const sorted = [...spans].sort((a, b) => a.end - b.end);
  const depth: number[] = [];
  sorted.forEach((span, i) => {
    const before = sorted.slice(0, i).map((prior, j) => (prior.end <= span.start ? (depth[j] ?? 0) : 0));
    depth.push(1 + Math.max(0, ...before));
  });
  return Math.max(0, ...depth);
}

export class RoundTrips {
  private spans: Span[] = [];
  private answeredAt: number | null = null;
  readonly db: Database;

  constructor(client: PGlite, private readonly tripMs = ROUND_TRIP_MS) {
    this.db = drizzle(this.traced(client), { schema });
  }

  async counted(ms: number): Promise<number> {
    const from = performance.now();
    await sleep(ms);
    return this.spans.filter((span) => span.start >= from && span.start < from + ms).length;
  }

  answered(): void {
    this.answeredAt = performance.now();
  }

  async measure(request: () => Promise<unknown>): Promise<number> {
    this.spans = [];
    this.answeredAt = null;
    await request();
    const answered = this.answeredAt ?? performance.now();
    await sleep(SETTLE_MS);
    return deepest(this.spans.filter((span) => span.end <= answered));
  }

  async warmed(request: () => Promise<unknown>): Promise<number> {
    await request();
    await sleep(SETTLE_MS);
    return this.measure(request);
  }

  private async trip<T>(work: () => Promise<T>): Promise<T> {
    const span = { start: performance.now(), end: Number.POSITIVE_INFINITY };
    this.spans.push(span);
    try {
      await sleep(this.tripMs);
      return await work();
    } finally {
      span.end = performance.now();
    }
  }

  private query(target: { query: Query }): Query {
    return (async (...args: Parameters<Query>) => this.trip(() => target.query(...args))) as Query;
  }

  private traced(client: PGlite): PGlite {
    const transaction: PGlite['transaction'] = async (callback) => {
      await this.trip(() => Promise.resolve());
      try {
        return await client.transaction((tx) => callback(new Proxy(tx, { get: (target, name, receiver) => (name === 'query' ? this.query(target) : Reflect.get(target, name, receiver)) })));
      } finally {
        await this.trip(() => Promise.resolve());
      }
    };
    return new Proxy(client, {
      get: (target, name, receiver) => {
        if (name === 'query') return this.query(target);
        if (name === 'transaction') return transaction;
        const value: unknown = Reflect.get(target, name, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
}
