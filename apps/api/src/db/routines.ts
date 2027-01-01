import { and, asc, desc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import type { RunState } from '@metro-labs/core/routine';
import { dropChatSessions } from './agent-sessions.js';
import { addChatAgents, type ChatRow, type MessageRow } from './chats.js';
import type { Database } from './client.js';
import { chatMessages, chats, routineRuns, routines } from './schema.js';

export type RoutinePause = 'maker_left' | 'no_server' | 'no_access';

export interface RoutineRow {
  id: string;
  owner: string;
  agent: string;
  createdBy: string;
  title: string;
  prompt: string;
  rule: string;
  enabled: boolean;
  paused: RoutinePause | null;
  nextAt: number | null;
  lastAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RunRow {
  chat: string;
  routine: string;
  at: number;
  state: RunState;
  error: string | null;
}

const ROUTINES_LISTED_MAX = 500;

export async function routinesOf(db: Database, owner: string): Promise<RoutineRow[]> {
  return db.select().from(routines).where(eq(routines.owner, owner)).orderBy(desc(routines.createdAt), asc(routines.id)).limit(ROUTINES_LISTED_MAX);
}

export async function routineOf(db: Database, owner: string, id: string): Promise<RoutineRow | null> {
  const rows = await db.select().from(routines).where(and(eq(routines.id, id), eq(routines.owner, owner))).limit(1);
  return rows[0] ?? null;
}

export async function routineCount(db: Database, owner: string): Promise<number> {
  const rows = await db.select({ count: sql<number>`count(*)::int` }).from(routines).where(eq(routines.owner, owner));
  return rows[0]?.count ?? 0;
}

export async function insertRoutine(db: Database, row: RoutineRow): Promise<void> {
  await db.insert(routines).values(row);
}

export type RoutineChange = Partial<Pick<RoutineRow, 'title' | 'prompt' | 'rule' | 'enabled' | 'paused' | 'nextAt'>>;

export async function updateRoutine(db: Database, id: string, set: RoutineChange, now: number): Promise<void> {
  await db.update(routines).set({ ...set, updatedAt: now }).where(eq(routines.id, id));
}

async function dropRunChats(db: Database, ids: readonly string[], now: number): Promise<void> {
  for (const chat of ids) await dropChatSessions(db, chat, now);
  if (ids.length > 0) await db.delete(chats).where(inArray(chats.id, [...ids]));
}

export async function deleteRoutine(db: Database, id: string, now: number): Promise<number> {
  return db.transaction(async (tx) => {
    const runs = await tx.select({ chat: routineRuns.chat }).from(routineRuns).where(eq(routineRuns.routine, id));
    await dropRunChats(tx, runs.map((run) => run.chat), now);
    await tx.delete(routines).where(eq(routines.id, id));
    return runs.length;
  });
}

export async function dropAgentRoutines(db: Database, agent: string): Promise<void> {
  await db.delete(routines).where(eq(routines.agent, agent));
}

export async function runsOf(db: Database, routine: string, max: number): Promise<RunRow[]> {
  return db.select().from(routineRuns).where(eq(routineRuns.routine, routine)).orderBy(desc(routineRuns.at), asc(routineRuns.chat)).limit(max);
}

export async function lastRunsOf(db: Database, ids: readonly string[]): Promise<Map<string, RunRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db.selectDistinctOn([routineRuns.routine]).from(routineRuns).where(inArray(routineRuns.routine, [...ids])).orderBy(routineRuns.routine, desc(routineRuns.at), asc(routineRuns.chat));
  return new Map(rows.map((row) => [row.routine, row]));
}

export async function claimDue(db: Database, now: number, max: number, next: (row: RoutineRow) => number | null): Promise<RoutineRow[]> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(routines)
      .where(and(eq(routines.enabled, true), isNotNull(routines.nextAt), lte(routines.nextAt, now)))
      .orderBy(asc(routines.nextAt))
      .limit(max)
      .for('update', { skipLocked: true });
    for (const row of due) {
      const nextAt = next(row);
      await tx.update(routines).set({ nextAt, enabled: nextAt !== null, lastAt: now }).where(eq(routines.id, row.id));
    }
    return due;
  });
}

export async function insertRun(db: Database, chat: ChatRow, first: MessageRow, run: RunRow): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(chats).values(chat);
    await addChatAgents(tx, chat);
    await tx.insert(chatMessages).values(first);
    await tx.insert(routineRuns).values(run);
    await tx.update(routines).set({ lastAt: run.at }).where(eq(routines.id, run.routine));
  });
}

export async function setRunState(db: Database, chat: string, state: RunState, error: string | null = null): Promise<void> {
  await db.update(routineRuns).set({ state, error }).where(eq(routineRuns.chat, chat));
}

export async function pruneRuns(db: Database, routine: string, keep: number, now: number): Promise<number> {
  return db.transaction(async (tx) => {
    const old = await tx.select({ chat: routineRuns.chat }).from(routineRuns).where(eq(routineRuns.routine, routine)).orderBy(desc(routineRuns.at), asc(routineRuns.chat)).offset(keep).limit(50);
    await dropRunChats(tx, old.map((run) => run.chat), now);
    return old.length;
  });
}
