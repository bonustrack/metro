import { and, asc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';
import { memoryReads } from './memory-schema.js';

export interface MemoryReadCount {
  owner: string;
  agent: string | null;
  user?: string | null;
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
    const key = `${row.owner}\n${row.agent ?? ''}\n${row.user ?? ''}\n${row.note}\n${row.day}`;
    const held = byKey.get(key);
    byKey.set(key, held === undefined ? { ...row } : { ...held, reads: held.reads + row.reads, at: Math.max(held.at, row.at) });
  }
  return [...byKey.values()];
}

const valuesOf = (rows: readonly MemoryReadCount[], reader: (row: MemoryReadCount) => string | null | undefined): SQL =>
  sql.join(
    rows.map((row) => sql`(${row.owner}, ${reader(row) ?? null}, ${row.note}, ${row.day}, ${row.reads}::integer, ${row.at}::bigint)`),
    sql`, `,
  );

async function recordAgentReads(db: Database, rows: readonly MemoryReadCount[]): Promise<void> {
  await db.execute(sql`
    INSERT INTO memory_reads (owner, agent, note, day, reads, last_at)
    SELECT v.owner, v.agent, v.note, v.day, v.reads, v.last_at FROM (VALUES ${valuesOf(rows, (row) => row.agent)}) AS v(owner, agent, note, day, reads, last_at)
    WHERE EXISTS (SELECT 1 FROM agents a WHERE a.id = v.agent AND a.owner = v.owner)
    ON CONFLICT (agent, note, day) DO UPDATE SET reads = memory_reads.reads + excluded.reads, last_at = greatest(memory_reads.last_at, excluded.last_at)`);
}

async function recordPersonReads(db: Database, rows: readonly MemoryReadCount[]): Promise<void> {
  await db.execute(sql`
    INSERT INTO memory_reads (owner, user_id, note, day, reads, last_at)
    SELECT v.owner, v.user_id, v.note, v.day, v.reads, v.last_at FROM (VALUES ${valuesOf(rows, (row) => row.user)}) AS v(owner, user_id, note, day, reads, last_at)
    WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = v.user_id AND m.organization = v.owner)
    ON CONFLICT (user_id, note, day) DO UPDATE SET reads = memory_reads.reads + excluded.reads, last_at = greatest(memory_reads.last_at, excluded.last_at)`);
}

export async function recordMemoryReads(db: Database, rows: readonly MemoryReadCount[]): Promise<void> {
  const counts = merged(rows);
  const byAgent = counts.filter((row) => row.agent !== null);
  const byPerson = counts.filter((row) => row.agent === null && (row.user ?? '') !== '');
  for (let at = 0; at < byAgent.length; at += INSERT_BATCH) await recordAgentReads(db, byAgent.slice(at, at + INSERT_BATCH));
  for (let at = 0; at < byPerson.length; at += INSERT_BATCH) await recordPersonReads(db, byPerson.slice(at, at + INSERT_BATCH));
}

export async function memoryReadsOf(db: Database, owner: string, agent: string, since: string, until: string): Promise<MemoryReadRow[]> {
  return db
    .select({ note: memoryReads.note, day: memoryReads.day, reads: memoryReads.reads, lastAt: memoryReads.lastAt })
    .from(memoryReads)
    .where(and(eq(memoryReads.owner, owner), eq(memoryReads.agent, agent), gte(memoryReads.day, since), lte(memoryReads.day, until)))
    .orderBy(asc(memoryReads.day), asc(memoryReads.note));
}

export async function moveMemoryReads(db: Database, agent: string, from: string, to: string): Promise<number> {
  await db.execute(sql`DELETE FROM memory_reads r USING memory_notes n WHERE r.owner = ${from} AND n.id = r.note AND ((r.agent = ${agent} AND n.store <> ${agent}) OR (r.agent IS DISTINCT FROM ${agent} AND n.store = ${agent}))`);
  const moved = await db.update(memoryReads).set({ owner: to }).where(and(eq(memoryReads.agent, agent), eq(memoryReads.owner, from))).returning({ note: memoryReads.note });
  return moved.length;
}
