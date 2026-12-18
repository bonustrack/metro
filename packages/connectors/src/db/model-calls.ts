import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import type { Database } from './database.js';
import { callerName } from './member-names.js';
import { modelCalls, modelWindows } from './schema.js';

type ModelCallRow = typeof modelCalls.$inferSelect;

export type NewModelCall = Omit<ModelCallRow, 'agentName'>;

export type CallTags = Pick<ModelCallRow, 'chat' | 'worker' | 'parent'>;

export const NO_TAGS: CallTags = { chat: null, worker: null, parent: null };

export type ModelWindowRow = typeof modelWindows.$inferSelect;

export type ModelWindow = Pick<ModelWindowRow, 'label' | 'used' | 'resetAt' | 'detail'>;

const MODEL_CALL_NAME_MAX = 256;

export async function recordModelCalls(db: Database, rows: NewModelCall[]): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(modelCalls).values(rows.map((row) => ({ ...row, agentName: callerName(row, MODEL_CALL_NAME_MAX) })));
}

export async function saveModelWindows(db: Database, owner: string, connection: string, windows: ModelWindow[], at: number): Promise<void> {
  await db.transaction(async (tx) => {
    const labels = windows.map((window) => window.label);
    const mine = and(eq(modelWindows.owner, owner), eq(modelWindows.connection, connection));
    await tx.delete(modelWindows).where(labels.length === 0 ? mine : and(mine, notInArray(modelWindows.label, labels)));
    if (windows.length === 0) return;
    await tx
      .insert(modelWindows)
      .values(windows.map((window) => ({ ...window, owner, connection, at })))
      .onConflictDoUpdate({
        target: [modelWindows.connection, modelWindows.label],
        set: { used: sql`excluded.used`, resetAt: sql`excluded.reset_at`, detail: sql`excluded.detail`, at: sql`excluded.at` },
        setWhere: eq(modelWindows.owner, owner),
      });
  });
}

export async function modelWindowsOf(db: Database, owner: string): Promise<ModelWindowRow[]> {
  return db.select().from(modelWindows).where(eq(modelWindows.owner, owner));
}

export interface ChatSpendRow {
  worker: string | null;
  parent: string | null;
  micros: number;
}

export const CHAT_SPEND_ROWS = 500;

export interface ChatModelRow {
  worker: string | null;
  parent: string | null;
  connection: string | null;
  provider: string | null;
  model: string;
  calls: number;
  tokens: number;
  micros: number;
}

export const CHAT_MODEL_ROWS = 500;

export async function chatModels(db: Database, owner: string, agent: string, chat: string): Promise<ChatModelRow[]> {
  const calls = sql<number>`count(*)`.mapWith(Number);
  const tokens = sql<number>`coalesce(sum(${modelCalls.inputTokens} + ${modelCalls.outputTokens} + ${modelCalls.cacheReadTokens} + ${modelCalls.cacheWrite5mTokens} + ${modelCalls.cacheWrite1hTokens}), 0)`.mapWith(Number);
  const micros = sql<number>`coalesce(sum(${modelCalls.costMicros}), 0)`.mapWith(Number);
  return db
    .select({ worker: modelCalls.worker, parent: sql<string | null>`max(${modelCalls.parent})`, connection: modelCalls.connection, provider: modelCalls.provider, model: modelCalls.model, calls, tokens, micros })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.chat, chat), eq(modelCalls.agent, agent), eq(modelCalls.outcome, 'ok')))
    .groupBy(modelCalls.worker, modelCalls.connection, modelCalls.provider, modelCalls.model)
    .orderBy(desc(calls), modelCalls.model, modelCalls.provider, modelCalls.connection, sql`${modelCalls.worker} nulls first`)
    .limit(CHAT_MODEL_ROWS);
}

export async function chatSpend(db: Database, owner: string, agent: string, chat: string): Promise<ChatSpendRow[]> {
  const micros = sql<number>`coalesce(sum(${modelCalls.costMicros}), 0)`.mapWith(Number);
  const rows = await db
    .select({ worker: modelCalls.worker, parent: sql<string | null>`max(${modelCalls.parent})`, micros })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.chat, chat), eq(modelCalls.agent, agent)))
    .groupBy(modelCalls.worker)
    .orderBy(desc(micros))
    .limit(CHAT_SPEND_ROWS);
  return rows.filter((row) => row.micros > 0);
}
