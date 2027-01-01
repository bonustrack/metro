import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { isRecord } from '@metro-labs/core/is-record';
import type { Database } from './database.js';
import { callerName } from './member-names.js';
import { modelCalls, modelWindows } from './schema.js';

type ModelCallRow = typeof modelCalls.$inferSelect;

export type NewModelCall = Omit<ModelCallRow, 'agentName'>;

export type CallTags = Pick<ModelCallRow, 'chat' | 'worker' | 'parent'>;

export const NO_TAGS: CallTags = { chat: null, worker: null, parent: null };

export type ModelWindowRow = typeof modelWindows.$inferSelect;

export type ModelWindow = Pick<ModelWindowRow, 'label' | 'used' | 'resetAt' | 'detail'> & { at?: number };

const MODEL_CALL_NAME_MAX = 256;

export async function recordModelCalls(db: Database, rows: NewModelCall[]): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(modelCalls).values(rows.map((row) => ({ ...row, agentName: callerName(row, MODEL_CALL_NAME_MAX) }))).onConflictDoNothing({ target: modelCalls.id });
}

export async function saveModelWindows(db: Database, owner: string, connection: string, windows: ModelWindow[], at: number): Promise<void> {
  await db.transaction(async (tx) => {
    const labels = windows.map((window) => window.label);
    const mine = and(eq(modelWindows.owner, owner), eq(modelWindows.connection, connection), lte(modelWindows.at, at));
    await tx.delete(modelWindows).where(labels.length === 0 ? mine : and(mine, notInArray(modelWindows.label, labels)));
    if (windows.length === 0) return;
    await tx
      .insert(modelWindows)
      .values(windows.map((window) => ({ ...window, owner, connection, at: window.at ?? at })))
      .onConflictDoUpdate({
        target: [modelWindows.connection, modelWindows.label],
        set: { used: sql`excluded.used`, resetAt: sql`excluded.reset_at`, detail: sql`excluded.detail`, at: sql`excluded.at` },
        setWhere: and(eq(modelWindows.owner, owner), lte(modelWindows.at, sql`excluded.at`)),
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

const CALL_TOKENS = sql<number>`${modelCalls.inputTokens} + ${modelCalls.outputTokens} + ${modelCalls.cacheReadTokens} + ${modelCalls.cacheWrite5mTokens} + ${modelCalls.cacheWrite1hTokens}`.mapWith(Number);

export type CallUse = Pick<ModelCallRow, 'id' | 'outcome' | 'provider' | 'model' | 'costMicros'> & { tokens: number };

export async function callUses(db: Database, owner: string, agent: string, ids: readonly string[]): Promise<CallUse[]> {
  if (ids.length === 0) return [];
  return db
    .select({ id: modelCalls.id, outcome: modelCalls.outcome, provider: modelCalls.provider, model: modelCalls.model, tokens: CALL_TOKENS, costMicros: modelCalls.costMicros })
    .from(modelCalls)
    .where(and(inArray(modelCalls.id, [...ids]), eq(modelCalls.owner, owner), eq(modelCalls.agent, agent), isNull(modelCalls.chat)));
}

export async function chatModels(db: Database, owner: string, agents: readonly string[], chat: string): Promise<ChatModelRow[]> {
  const calls = sql<number>`count(*)`.mapWith(Number);
  const tokens = sql<number>`coalesce(sum(${CALL_TOKENS}), 0)`.mapWith(Number);
  const micros = sql<number>`coalesce(sum(${modelCalls.costMicros}), 0)`.mapWith(Number);
  return db
    .select({ worker: modelCalls.worker, parent: sql<string | null>`max(${modelCalls.parent})`, connection: modelCalls.connection, provider: modelCalls.provider, model: modelCalls.model, calls, tokens, micros })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.chat, chat), inArray(modelCalls.agent, [...agents]), eq(modelCalls.outcome, 'ok')))
    .groupBy(modelCalls.worker, modelCalls.connection, modelCalls.provider, modelCalls.model)
    .orderBy(desc(calls), modelCalls.model, modelCalls.provider, modelCalls.connection, sql`${modelCalls.worker} nulls first`)
    .limit(CHAT_MODEL_ROWS);
}

export async function chatSpend(db: Database, owner: string, agents: readonly string[], chat: string): Promise<ChatSpendRow[]> {
  const micros = sql<number>`coalesce(sum(${modelCalls.costMicros}), 0)`.mapWith(Number);
  const rows = await db
    .select({ worker: modelCalls.worker, parent: sql<string | null>`max(${modelCalls.parent})`, micros })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.chat, chat), inArray(modelCalls.agent, [...agents])))
    .groupBy(modelCalls.worker)
    .orderBy(desc(micros))
    .limit(CHAT_SPEND_ROWS);
  return rows.filter((row) => row.micros > 0);
}

export interface ReplyWindow {
  message: string;
  after: number;
  until: number;
}

export interface ReplyModelRow {
  message: string;
  model: string;
  connection: string | null;
  limited: boolean;
}

export type HeldKind = 'limit' | 'sign-in' | 'error';

export interface HeldModel {
  model: string;
  connection: string;
  until: number | null;
  kind: HeldKind;
}

export interface ReplyHeldRow {
  message: string;
  held: HeldModel[];
}

const REPLY_WINDOWS_MAX = 200;
const REPLY_ROWS = 2_000;
const LIMITED_STATUS = 429;
const HELD_MAX = 9;
const HELD_MODEL_MAX = 128;
const HELD_CONNECTION_MAX = 64;
const HELD_TEXT_MAX = 2_048;
const HELD_KINDS: readonly HeldKind[] = ['limit', 'sign-in', 'error'];

export function heldText(held: readonly HeldModel[]): string {
  const clipped = held.slice(0, HELD_MAX).map(({ model, connection, until, kind }) => ({ model: model.slice(0, HELD_MODEL_MAX), connection: connection.slice(0, HELD_CONNECTION_MAX), until, kind }));
  for (let count = clipped.length; count > 0; count -= 1) {
    const text = JSON.stringify(clipped.slice(0, count));
    if (text.length <= HELD_TEXT_MAX) return text;
  }
  return '[]';
}

function heldModelOf(value: unknown): HeldModel | null {
  if (!isRecord(value) || typeof value.model !== 'string' || typeof value.connection !== 'string') return null;
  const kind = HELD_KINDS.find((one) => one === value.kind);
  const until = typeof value.until === 'number' && Number.isFinite(value.until) ? value.until : null;
  return kind === undefined ? null : { model: value.model, connection: value.connection, until, kind };
}

function heldListOf(text: string | null): HeldModel[] | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.flatMap((value) => heldModelOf(value) ?? []) : null;
  } catch {
    return null;
  }
}

const windowAt = (windows: readonly ReplyWindow[], bucket: number): ReplyWindow | undefined => (bucket % 2 === 1 ? windows[(bucket - 1) / 2] : undefined);

interface ReplyScope {
  kept: readonly ReplyWindow[];
  bucket: SQL<number>;
  where: SQL | undefined;
}

function replyScope(owner: string, agent: string, chat: string, windows: readonly ReplyWindow[]): ReplyScope | null {
  const kept = windows.slice(-REPLY_WINDOWS_MAX);
  const first = kept[0];
  const last = kept.at(-1);
  if (first === undefined || last === undefined) return null;
  const edges = kept.flatMap((one) => [sql`${one.after + 1}::bigint`, sql`${one.until + 1}::bigint`]);
  const bucket = sql<number>`width_bucket(${modelCalls.at}, array[${sql.join(edges, sql`, `)}])`.mapWith(Number);
  const answered = or(eq(modelCalls.outcome, 'ok'), and(eq(modelCalls.outcome, 'rate_limited'), eq(modelCalls.status, LIMITED_STATUS)));
  const mainThread = and(isNull(modelCalls.worker), eq(modelCalls.lane, 'main'), eq(modelCalls.kind, 'main'));
  return { kept, bucket, where: and(eq(modelCalls.owner, owner), eq(modelCalls.chat, chat), eq(modelCalls.agent, agent), mainThread, answered, gt(modelCalls.at, first.after), lte(modelCalls.at, last.until)) };
}

export async function replyModels(db: Database, owner: string, agent: string, chat: string, windows: readonly ReplyWindow[]): Promise<ReplyModelRow[]> {
  const scope = replyScope(owner, agent, chat, windows);
  if (scope === null) return [];
  const rows = await db
    .selectDistinct({ bucket: scope.bucket, model: modelCalls.model, connection: modelCalls.connection, limited: sql<boolean>`${modelCalls.outcome} <> 'ok'` })
    .from(modelCalls)
    .where(scope.where)
    .limit(REPLY_ROWS);
  return rows.flatMap(({ bucket: at, ...row }) => {
    const one = windowAt(scope.kept, at);
    return one === undefined ? [] : [{ message: one.message, ...row }];
  });
}

export async function replyHolds(db: Database, owner: string, agent: string, chat: string, windows: readonly ReplyWindow[]): Promise<ReplyHeldRow[]> {
  const scope = replyScope(owner, agent, chat, windows);
  if (scope === null) return [];
  const rows = await db
    .selectDistinct({ bucket: scope.bucket, held: modelCalls.held })
    .from(modelCalls)
    .where(and(scope.where, isNotNull(modelCalls.held)))
    .limit(REPLY_ROWS);
  if (rows.length >= REPLY_ROWS) return [];
  return rows.flatMap(({ bucket: at, held: text }) => {
    const one = windowAt(scope.kept, at);
    const held = heldListOf(text);
    return one === undefined || held === null ? [] : [{ message: one.message, held }];
  });
}
