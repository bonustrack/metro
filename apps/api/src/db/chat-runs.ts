import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { RECHECKS_MAX } from '@metro-labs/core/chat-agents';
import { newId } from '@metro-labs/core/ids';
import type { Database } from './client.js';
import { insertPost, messageColumns, type MessageRow, type NewMessage } from './chats.js';
import { chatAgents, chatMessages, chats } from './schema.js';

export const LEASE_FIRST_MS = 60_000;
export const LEASE_MS = 3 * 60_000;
export const RUNS_LIVE_MAX = 10;
export const FAILURES_MAX = 3;
const FAILED_PAUSE_MS = 15_000;

export type AgentRow = typeof chatAgents.$inferSelect;

export interface Claimed {
  chat: string;
  agent: string;
  run: string;
  cursor: number;
  tries: number;
}

const at = (chat: string, agent: string): SQL | undefined => and(eq(chatAgents.chat, chat), eq(chatAgents.agent, agent));

const holds = (chat: string, agent: string, run: string): SQL | undefined => and(at(chat, agent), eq(chatAgents.run, run));

const FREE = { run: null, runSeq: null, runFor: null, rechecks: 0 };

const forOthers = (agent: string): SQL | undefined =>
  or(
    and(eq(chatMessages.role, 'assistant'), ne(chatMessages.agent, agent)),
    and(eq(chatMessages.role, 'user'), isNotNull(chatMessages.asked), sql`not jsonb_exists(${chatMessages.asked}, ${agent}::text)`),
  );

export interface Span {
  after: number;
  before?: number;
}

const within = (chat: string, { after, before }: Span): SQL | undefined => and(eq(chatMessages.chat, chat), gt(chatMessages.seq, after), before === undefined ? undefined : sql`${chatMessages.seq} < ${before}`);

export interface Unread {
  rows: MessageRow[];
  total: number;
}

export async function unreadBy(db: Database, chat: string, agent: string, span: Span, max: number): Promise<Unread> {
  const scope = and(within(chat, span), or(eq(chatMessages.role, 'aside'), forOthers(agent)));
  const rows = await db.select(messageColumns).from(chatMessages).where(scope).orderBy(desc(chatMessages.seq)).limit(max + 1);
  if (rows.length <= max) return { rows: rows.reverse(), total: rows.length };
  const [all] = await db.select({ total: count() }).from(chatMessages).where(scope);
  return { rows: rows.slice(0, max).reverse(), total: all?.total ?? rows.length };
}

export async function lastAsked(db: Database, chat: string, agent: string, before: number): Promise<number> {
  const asked = or(isNull(chatMessages.asked), sql`jsonb_exists(${chatMessages.asked}, ${agent}::text)`);
  const [row] = await db.select({ seq: chatMessages.seq }).from(chatMessages).where(and(within(chat, { after: 0, before }), eq(chatMessages.role, 'user'), asked)).orderBy(desc(chatMessages.seq)).limit(1);
  return row?.seq ?? 0;
}

async function newer(db: Database, chat: string, agent: string, after: number): Promise<boolean> {
  const rows = await db.select({ seq: chatMessages.seq }).from(chatMessages).where(and(within(chat, { after }), forOthers(agent))).limit(1);
  return rows.length > 0;
}

export async function agentRowsOf(db: Database, ids: readonly string[]): Promise<AgentRow[]> {
  if (ids.length === 0) return [];
  return db.select().from(chatAgents).where(inArray(chatAgents.chat, [...ids])).orderBy(asc(chatAgents.addedAt), asc(chatAgents.agent));
}

export const isLive = (row: Pick<AgentRow, 'run' | 'wakeAt'>, now: number): boolean => row.run !== null && row.wakeAt !== null && row.wakeAt > now;

async function liveIn(db: Database, ids: readonly string[], now: number): Promise<Map<string, number>> {
  const live = new Map<string, number>();
  for (const row of await agentRowsOf(db, ids)) if (isLive(row, now)) live.set(row.chat, (live.get(row.chat) ?? 0) + 1);
  return live;
}

const roomIn = (now: number): SQL => sql`(select count(*) from "chat_agents" as "live" where "live"."chat" = "chat_agents"."chat" and "live"."run" is not null and "live"."wake_at" > ${now}) < ${RUNS_LIVE_MAX}`;

export async function claimRuns(db: Database, now: number, max: number): Promise<Claimed[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('metro-chat-runs', 0))`);
    const due = await tx.select().from(chatAgents).where(and(lte(chatAgents.wakeAt, now), roomIn(now))).orderBy(asc(chatAgents.wakeAt), asc(chatAgents.addedAt)).limit(max).for('update', { skipLocked: true });
    const live = await liveIn(tx, [...new Set(due.map((row) => row.chat))], now);
    const claimed: Claimed[] = [];
    for (const row of due) {
      const busy = live.get(row.chat) ?? 0;
      if (busy >= RUNS_LIVE_MAX) continue;
      live.set(row.chat, busy + 1);
      const run = newId();
      const tries = row.run === null ? row.tries : row.tries + 1;
      await tx.update(chatAgents).set({ ...FREE, run, tries, wakeAt: now + LEASE_FIRST_MS }).where(at(row.chat, row.agent));
      claimed.push({ chat: row.chat, agent: row.agent, run, cursor: row.cursor, tries });
    }
    return claimed;
  });
}

export async function startRun(db: Database, { chat, agent, run }: Claimed, seq: number, person: string): Promise<boolean> {
  const rows = await db.update(chatAgents).set({ runSeq: seq, runFor: person }).where(holds(chat, agent, run)).returning({ run: chatAgents.run });
  return rows.length > 0;
}

export async function freeRun(db: Database, { chat, agent, run }: Claimed, change: { wakeAt: number | null; cursor?: number }): Promise<void> {
  await db.update(chatAgents).set({ ...FREE, ...change, ...(change.cursor === undefined ? {} : { tries: 0 }) }).where(holds(chat, agent, run));
}

export async function renewRun(db: Database, chat: string, agent: string, run: string, now: number): Promise<boolean> {
  const rows = await db.update(chatAgents).set({ wakeAt: now + LEASE_MS }).where(holds(chat, agent, run)).returning({ run: chatAgents.run });
  return rows.length > 0;
}

export type RunEnd = { pass: true } | { failed: true } | { draft: (run: { id: string; person: string }) => NewMessage };

export type RunOutcome = { kind: 'gone' | 'done' | 'posted' | 'again' } | ({ kind: 'recheck' } & Span);

async function heldRun(tx: Database, chat: string, agent: string, run: string): Promise<(AgentRow & { runSeq: number; runFor: string }) | null> {
  const [row] = await tx.select().from(chatAgents).where(holds(chat, agent, run)).for('update');
  return row === undefined || row.runSeq === null || row.runFor === null ? null : { ...row, runSeq: row.runSeq, runFor: row.runFor };
}

async function settle(tx: Database, row: AgentRow & { runSeq: number }, now: number): Promise<void> {
  const more = await newer(tx, row.chat, row.agent, row.runSeq);
  await tx.update(chatAgents).set({ ...FREE, cursor: sql`greatest(${chatAgents.cursor}, ${row.runSeq})`, tries: 0, wakeAt: more ? now : null }).where(at(row.chat, row.agent));
}

export const lastSeq = async (tx: Database, chat: string): Promise<number> => {
  const [top] = await tx.select({ seq: chatMessages.seq }).from(chatMessages).where(eq(chatMessages.chat, chat)).orderBy(desc(chatMessages.seq)).limit(1);
  return top?.seq ?? 0;
};

async function recheck(tx: Database, row: AgentRow & { runSeq: number }, now: number): Promise<RunOutcome | null> {
  if (row.rechecks >= RECHECKS_MAX || !(await newer(tx, row.chat, row.agent, row.runSeq))) return null;
  const seq = await lastSeq(tx, row.chat);
  await tx.update(chatAgents).set({ runSeq: seq, rechecks: row.rechecks + 1, wakeAt: now + LEASE_MS }).where(at(row.chat, row.agent));
  return { kind: 'recheck', after: row.runSeq, before: seq + 1 };
}

async function failRun(tx: Database, row: AgentRow & { runSeq: number }, now: number): Promise<RunOutcome> {
  if (row.tries + 1 >= FAILURES_MAX) {
    await settle(tx, row, now);
    return { kind: 'done' };
  }
  await tx.update(chatAgents).set({ ...FREE, tries: row.tries + 1, wakeAt: now + FAILED_PAUSE_MS }).where(at(row.chat, row.agent));
  return { kind: 'again' };
}

export async function endRun(db: Database, key: { chat: string; agent: string; run: string }, end: RunEnd, now: number): Promise<RunOutcome> {
  return db.transaction(async (tx) => {
    if ('draft' in end) await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, key.chat)).for('update');
    const row = await heldRun(tx, key.chat, key.agent, key.run);
    if (row === null) return { kind: 'gone' };
    if ('failed' in end) return failRun(tx, row, now);
    if ('draft' in end) {
      const again = await recheck(tx, row, now);
      if (again !== null) return again;
      await insertPost(tx, end.draft({ id: key.run, person: row.runFor }), { wakes: true });
    }
    await settle(tx, row, now);
    return { kind: 'draft' in end ? 'posted' : 'done' };
  });
}

export async function stopRuns(db: Database, chat: string): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chat)).for('update');
    const seq = await lastSeq(tx, chat);
    await tx.update(chats).set({ stoppedSeq: seq }).where(eq(chats.id, chat));
    await tx.update(chatAgents).set({ ...FREE, tries: 0, wakeAt: null, workersUntil: null }).where(eq(chatAgents.chat, chat));
    return seq;
  });
}

export async function wakeWaiting(db: Database, chat: string, now: number): Promise<void> {
  await db.update(chatAgents).set({ wakeAt: now }).where(and(eq(chatAgents.chat, chat), isNull(chatAgents.run), gt(chatAgents.wakeAt, now)));
}

export async function resumeAt(db: Database, chat: string, seq: number): Promise<void> {
  await db.update(chats).set({ stoppedSeq: sql`least(${chats.stoppedSeq}, ${seq - 1})` }).where(eq(chats.id, chat));
}
