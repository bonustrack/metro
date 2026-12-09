import { and, asc, desc, eq, gte, inArray, isNotNull, lt, ne, sql, type Column, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';
import { memoryNotes, memoryReads, memoryRevisions } from './memory-schema.js';
import { agents } from './schema.js';

const DAY_MS = 86_400_000;

const READS_COUNTED_FROM = Date.UTC(2026, 11, 6);

export interface MemoryUsageRange {
  owner: string;
  agent?: string;
  stores?: readonly string[];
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

export interface MemoryAgentRow {
  id: string;
  name: string | null;
  kind: string;
}

export interface AgentNotesLoad {
  agent: string;
  notes: number;
  bytes: number;
  notRead30: number;
  notRead60: number;
  notRead90: number;
}

export interface AgentReads {
  agent: string;
  reads: number;
  lastReadAt: number | null;
}

export interface AgentWrites {
  agent: string;
  writes: number;
  lastWriteAt: number | null;
}

export interface MostReadNote {
  agent: string;
  note: string;
  path: string;
  reads: number;
  lastReadAt: number;
}

const whole = (expression: SQL): SQL<number> => sql<number>`(${expression})::int`;

const dayText = (at: number): string => new Date(at).toISOString().slice(0, 10);

const ofAgent = (column: Column, range: MemoryUsageRange): SQL | undefined => (range.agent === undefined ? undefined : eq(column, range.agent));

const ofStores = (column: Column, range: MemoryUsageRange): SQL | undefined => (range.stores === undefined ? undefined : inArray(column, [...range.stores]));

const readsOf = (range: MemoryUsageRange): SQL | undefined => and(eq(memoryReads.owner, range.owner), ofAgent(memoryReads.agent, range), ofStores(memoryReads.agent, range));

const readDaysOf = (range: MemoryUsageRange): SQL => sql`${memoryReads.day} >= ${dayText(range.since)} and ${memoryReads.day} <= ${dayText(range.until - 1)}`;

export async function memoryReadsPerDay(db: Database, range: MemoryUsageRange): Promise<MemoryReadDay[]> {
  return db
    .select({ day: memoryReads.day, reads: whole(sql`sum(${memoryReads.reads})`) })
    .from(memoryReads)
    .where(and(readsOf(range), readDaysOf(range)))
    .groupBy(memoryReads.day);
}

export async function memoryReadsPerNote(db: Database, range: MemoryUsageRange): Promise<MemoryNoteReads[]> {
  return db
    .select({
      note: memoryReads.note,
      reads: whole(sql`coalesce(sum(${memoryReads.reads}) filter (where ${readDaysOf(range)}), 0)`),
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
    ofAgent(memoryNotes.store, range),
    ofStores(memoryNotes.store, range),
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
    .where(and(eq(memoryNotes.owner, owner), eq(memoryNotes.store, agent), eq(memoryNotes.deleted, false)))
    .groupBy(memoryNotes.id);
}

export async function memoryAgentsOf(db: Database, owner: string): Promise<MemoryAgentRow[]> {
  return db.select({ id: agents.id, name: sql<string | null>`coalesce(${agents.name}, ${agents.host})`, kind: agents.kind }).from(agents).where(eq(agents.owner, owner));
}

const quietBetween = (since: SQL, now: number, from: number, to?: number): SQL<number> =>
  whole(sql`count(*) filter (where ${since} <= ${now - from * DAY_MS}::bigint${to === undefined ? sql`` : sql` and ${since} > ${now - to * DAY_MS}::bigint`})`);

const ofAgents = <T extends { agent: string | null }>(rows: readonly T[]): (T & { agent: string })[] => rows.flatMap((row) => (row.agent === null ? [] : [{ ...row, agent: row.agent }]));

export async function liveNotesPerAgent(db: Database, owner: string, now: number): Promise<AgentNotesLoad[]> {
  const lastRead = sql`(select max(${memoryReads.lastAt}) from ${memoryReads} where ${memoryReads.agent} = ${memoryNotes.store} and ${memoryReads.note} = ${memoryNotes.id})`;
  const added = sql`(select min(${memoryRevisions.createdAt}) from ${memoryRevisions} where ${memoryRevisions.note} = ${memoryNotes.id})`;
  const counted = sql`${READS_COUNTED_FROM}::bigint`;
  const live = db
    .select({ agent: memoryNotes.store, size: memoryNotes.size, quietSince: sql<number>`greatest(coalesce(${lastRead}, ${added}, ${counted}), ${counted})`.as('quiet_since') })
    .from(memoryNotes)
    .where(and(eq(memoryNotes.owner, owner), isNotNull(memoryNotes.store), eq(memoryNotes.deleted, false)))
    .as('live');
  const since = sql`${live.quietSince}`;
  const rows = await db
    .select({
      agent: live.agent,
      notes: whole(sql`count(*)`),
      bytes: sql<number>`coalesce(sum(${live.size}), 0)::float8`,
      notRead30: quietBetween(since, now, 30, 60),
      notRead60: quietBetween(since, now, 60, 90),
      notRead90: quietBetween(since, now, 90),
    })
    .from(live)
    .groupBy(live.agent);
  return ofAgents(rows);
}

export async function memoryReadsPerAgent(db: Database, range: MemoryUsageRange): Promise<AgentReads[]> {
  return db
    .select({
      agent: memoryReads.agent,
      reads: whole(sql`coalesce(sum(${memoryReads.reads}) filter (where ${readDaysOf(range)}), 0)`),
      lastReadAt: sql<number | null>`max(${memoryReads.lastAt})::float8`,
    })
    .from(memoryReads)
    .where(and(eq(memoryReads.owner, range.owner), ofStores(memoryReads.agent, range)))
    .groupBy(memoryReads.agent);
}

export async function memoryWritesPerAgent(db: Database, range: MemoryUsageRange): Promise<AgentWrites[]> {
  const inside = sql`${memoryRevisions.createdAt} >= ${range.since}::bigint and ${memoryRevisions.createdAt} < ${range.until}::bigint`;
  const rows = await db
    .select({ agent: memoryNotes.store, writes: whole(sql`count(*) filter (where ${inside})`), lastWriteAt: sql<number | null>`max(${memoryRevisions.createdAt})::float8` })
    .from(memoryRevisions)
    .innerJoin(memoryNotes, eq(memoryNotes.id, memoryRevisions.note))
    .where(and(eq(memoryNotes.owner, range.owner), isNotNull(memoryNotes.store), ofStores(memoryNotes.store, range), ne(memoryRevisions.kind, 'import')))
    .groupBy(memoryNotes.store);
  return ofAgents(rows);
}

export async function mostReadNotes(db: Database, range: MemoryUsageRange, limit: number): Promise<MostReadNote[]> {
  const reads = sql`sum(${memoryReads.reads})`;
  const last = sql`max(${memoryReads.lastAt})`;
  return db
    .select({ agent: memoryReads.agent, note: memoryReads.note, path: memoryNotes.path, reads: whole(reads), lastReadAt: sql<number>`${last}::float8` })
    .from(memoryReads)
    .innerJoin(memoryNotes, and(eq(memoryNotes.id, memoryReads.note), eq(memoryNotes.store, memoryReads.agent), eq(memoryNotes.owner, memoryReads.owner)))
    .where(and(readsOf(range), readDaysOf(range), eq(memoryNotes.deleted, false)))
    .groupBy(memoryReads.agent, memoryReads.note, memoryNotes.path)
    .orderBy(desc(reads), desc(last), asc(memoryReads.note))
    .limit(limit);
}
