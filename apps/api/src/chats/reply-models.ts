import { errMsg, log } from '@metro-labs/core/log';
import { replyHolds, replyModels, type HeldModel, type ReplyHeldRow, type ReplyModelRow, type ReplyWindow } from '@metro-labs/connectors/db/model-calls';
import type { Database } from '../db/client.js';
import type { ChatRow, MessageRow } from '../db/chats.js';

export const REPLY_SETTLE_MS = 10_000;

export interface ReplyModel {
  model: string;
  connection: string | null;
}

type ReplyHeld = Omit<HeldModel, 'connection'>;

export interface ReplyModels {
  message: string;
  used: ReplyModel[];
  limited: string[];
  held: ReplyHeld[];
}

type WindowRow = Pick<MessageRow, 'id' | 'role' | 'replyTo' | 'at' | 'agent'>;

export function replyWindows(rows: readonly WindowRow[], now: number): ReplyWindow[] {
  const asked = new Map(rows.flatMap((row) => (row.role === 'user' ? [[row.id, row.at] as const] : [])));
  const replies = rows.filter((row) => row.role === 'assistant').sort((a, b) => a.at - b.at);
  const windows: ReplyWindow[] = [];
  let edge = Number.NEGATIVE_INFINITY;
  for (const reply of replies) {
    const start = reply.replyTo === null ? undefined : asked.get(reply.replyTo);
    if (start !== undefined && now - reply.at >= REPLY_SETTLE_MS) windows.push({ message: reply.id, after: Math.min(reply.at, Math.max(edge, start)), until: reply.at });
    edge = reply.at;
  }
  return windows;
}

const byModel = (a: ReplyModel, b: ReplyModel): number => a.model.localeCompare(b.model) || (a.connection ?? '').localeCompare(b.connection ?? '');

const NO_END = Number.MAX_SAFE_INTEGER;

const soonestOf = (entries: HeldModel[]): HeldModel | undefined => entries.sort((a, b) => (a.until ?? NO_END) - (b.until ?? NO_END))[0];

function heldOf(model: string, lists: readonly (readonly HeldModel[])[]): ReplyHeld[] {
  const picks = lists.flatMap((list) => soonestOf(list.filter((one) => one.model === model)) ?? []);
  const last = picks.length < lists.length ? undefined : picks.sort((a, b) => (b.until ?? -1) - (a.until ?? -1) || b.kind.localeCompare(a.kind))[0];
  return last === undefined ? [] : [{ model, until: last.until, kind: last.kind }];
}

function heldIn(lists: readonly (readonly HeldModel[])[]): ReplyHeld[] {
  const models = [...new Set(lists[0]?.map((one) => one.model) ?? [])].sort();
  return models.flatMap((model) => heldOf(model, lists));
}

export function gathered(rows: readonly ReplyModelRow[], holds: readonly ReplyHeldRow[], windows: readonly ReplyWindow[]): ReplyModels[] {
  const found = new Map<string, ReplyModels>();
  for (const { message, model, connection, limited } of rows) {
    const one = found.get(message) ?? { message, used: [], limited: [], held: [] };
    if (limited) one.limited = [...new Set([...one.limited, model])].sort();
    else one.used = [...one.used, { model, connection }].sort(byModel);
    found.set(message, one);
  }
  return windows.flatMap((window) => {
    const one = found.get(window.message);
    if (one === undefined || one.used.length === 0) return [];
    return [{ ...one, held: heldIn(holds.flatMap((hold) => (hold.message === window.message ? [hold.held] : []))) }];
  });
}

const writtenBy = (row: WindowRow, agent: string): boolean => (row.agent ?? agent) === agent;

async function modelsOfAgent(db: Database, row: ChatRow, agent: string, rows: readonly MessageRow[], now: number): Promise<ReplyModels[]> {
  const windows = replyWindows(rows.filter((one) => one.role !== 'assistant' || writtenBy(one, agent)), now);
  const [models, holds] = await Promise.all([replyModels(db, row.owner, agent, row.id, windows), replyHolds(db, row.owner, agent, row.id, windows)]);
  return gathered(models, holds, windows);
}

export async function replyModelsOf(db: Database, row: ChatRow, rows: readonly MessageRow[], now: number): Promise<ReplyModels[]> {
  try {
    const spoke = row.agents.filter((agent) => rows.some((one) => one.role === 'assistant' && writtenBy(one, agent)));
    return (await Promise.all(spoke.map((agent) => modelsOfAgent(db, row, agent, rows, now)))).flat();
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: the models that answered each reply could not be read, so the chat shows without them');
    return [];
  }
}
