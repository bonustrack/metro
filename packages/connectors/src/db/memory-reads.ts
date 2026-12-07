import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Database } from './database.js';
import { memoryReads } from './memory-schema.js';

export interface MemoryReadCount {
  owner: string;
  agent: string;
  note: string;
  day: string;
  reads: number;
  at: number;
}

export interface MemoryReadRow {
  note: string;
  day: string;
  reads: number;
  lastAt: number;
}

const INSERT_BATCH = 500;

export const memoryReadDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

function merged(rows: readonly MemoryReadCount[]): MemoryReadCount[] {
  const byKey = new Map<string, MemoryReadCount>();
  for (const row of rows) {
    const key = `${row.owner}\n${row.agent}\n${row.note}\n${row.day}`;
    const held = byKey.get(key);
    byKey.set(key, held === undefined ? { ...row } : { ...held, reads: held.reads + row.reads, at: Math.max(held.at, row.at) });
  }
  return [...byKey.values()];
}

export async function recordMemoryReads(db: Database, rows: readonly MemoryReadCount[]): Promise<void> {
  const counts = merged(rows);
  for (let at = 0; at < counts.length; at += INSERT_BATCH) {
    const values = sql.join(
      counts.slice(at, at + INSERT_BATCH).map((row) => sql`(${row.owner}, ${row.agent}, ${row.note}, ${row.day}, ${row.reads}::integer, ${row.at}::bigint)`),
      sql`, `,
    );
    await db.execute(sql`
      INSERT INTO memory_reads (owner, agent, note, day, reads, last_at)
      SELECT v.owner, v.agent, v.note, v.day, v.reads, v.last_at FROM (VALUES ${values}) AS v(owner, agent, note, day, reads, last_at)
      WHERE EXISTS (SELECT 1 FROM agents a WHERE a.id = v.agent AND a.owner = v.owner)
      ON CONFLICT (agent, note, day) DO UPDATE SET reads = memory_reads.reads + excluded.reads, last_at = greatest(memory_reads.last_at, excluded.last_at)`);
  }
}

export async function memoryReadsOf(db: Database, owner: string, agent: string, since: string, until: string): Promise<MemoryReadRow[]> {
  return db
    .select({ note: memoryReads.note, day: memoryReads.day, reads: memoryReads.reads, lastAt: memoryReads.lastAt })
    .from(memoryReads)
    .where(and(eq(memoryReads.owner, owner), eq(memoryReads.agent, agent), gte(memoryReads.day, since), lte(memoryReads.day, until)))
    .orderBy(asc(memoryReads.day), asc(memoryReads.note));
}

export async function moveMemoryReads(db: Database, agent: string, from: string, to: string): Promise<number> {
  await db.execute(sql`DELETE FROM memory_reads r USING memory_notes n WHERE r.owner = ${from} AND n.id = r.note AND ((r.agent = ${agent} AND n.store <> ${agent}) OR (r.agent <> ${agent} AND n.store = ${agent}))`);
  const moved = await db.update(memoryReads).set({ owner: to }).where(and(eq(memoryReads.agent, agent), eq(memoryReads.owner, from))).returning({ note: memoryReads.note });
  return moved.length;
}
