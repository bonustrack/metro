import { and, eq, gte, lt, lte, ne, sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';
import { memoryNotes, memoryReads, memoryRevisions } from './memory-schema.js';

const DAY_MS = 86_400_000;

export interface MemoryUsageRange {
  owner: string;
  agent: string;
  since: number;
  until: number;
}

export interface MemoryReadDay {
  day: string;
  reads: number;
}

export interface MemoryWriteDay {
  day: number;
  writes: number;
}

export interface MemoryNoteReads {
  note: string;
  reads: number;
  lastReadAt: number;
}

export interface MemoryNoteAdded {
  note: string;
  addedAt: number | null;
}

const whole = (expression: SQL): SQL<number> => sql<number>`(${expression})::int`;

const dayText = (at: number): string => new Date(at).toISOString().slice(0, 10);

const readsOf = (range: MemoryUsageRange): SQL | undefined => and(eq(memoryReads.owner, range.owner), eq(memoryReads.agent, range.agent));

export async function memoryReadsPerDay(db: Database, range: MemoryUsageRange): Promise<MemoryReadDay[]> {
  return db
    .select({ day: memoryReads.day, reads: whole(sql`sum(${memoryReads.reads})`) })
    .from(memoryReads)
    .where(and(readsOf(range), gte(memoryReads.day, dayText(range.since)), lte(memoryReads.day, dayText(range.until - 1))))
    .groupBy(memoryReads.day);
}

export async function memoryReadsPerNote(db: Database, range: MemoryUsageRange): Promise<MemoryNoteReads[]> {
  const inside = sql`${memoryReads.day} >= ${dayText(range.since)} and ${memoryReads.day} <= ${dayText(range.until - 1)}`;
  return db
    .select({
      note: memoryReads.note,
      reads: whole(sql`coalesce(sum(${memoryReads.reads}) filter (where ${inside}), 0)`),
      lastReadAt: sql<number>`max(${memoryReads.lastAt})::float8`,
    })
    .from(memoryReads)
    .where(readsOf(range))
    .groupBy(memoryReads.note);
}

export async function memoryWritesPerDay(db: Database, range: MemoryUsageRange): Promise<MemoryWriteDay[]> {
  const day = whole(sql`(${memoryRevisions.createdAt} - ${range.since}::bigint) / ${DAY_MS}::bigint`);
  const counted = and(
    eq(memoryNotes.owner, range.owner),
    eq(memoryNotes.agent, range.agent),
    gte(memoryRevisions.createdAt, range.since),
    lt(memoryRevisions.createdAt, range.until),
    ne(memoryRevisions.kind, 'import'),
  );
  return db.select({ day, writes: whole(sql`count(*)`) }).from(memoryRevisions).innerJoin(memoryNotes, eq(memoryNotes.id, memoryRevisions.note)).where(counted).groupBy(sql`1`);
}

export async function liveNotesAdded(db: Database, owner: string, agent: string): Promise<MemoryNoteAdded[]> {
  return db
    .select({ note: memoryNotes.id, addedAt: sql<number | null>`min(${memoryRevisions.createdAt})::float8` })
    .from(memoryNotes)
    .leftJoin(memoryRevisions, eq(memoryRevisions.note, memoryNotes.id))
    .where(and(eq(memoryNotes.owner, owner), eq(memoryNotes.agent, agent), eq(memoryNotes.deleted, false)))
    .groupBy(memoryNotes.id);
}
