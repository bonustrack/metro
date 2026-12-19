import { errMsg, log } from '@metro-labs/core/log';
import { replyModels, type ReplyModelRow, type ReplyWindow } from '@metro-labs/connectors/db/model-calls';
import type { Database } from '../db/client.js';
import type { ChatRow, MessageRow } from '../db/chats.js';

export const REPLY_SETTLE_MS = 10_000;

export interface ReplyModel {
  model: string;
  connection: string | null;
}

export interface ReplyModels {
  message: string;
  used: ReplyModel[];
  limited: string[];
}

type WindowRow = Pick<MessageRow, 'id' | 'role' | 'replyTo' | 'at'>;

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

function gathered(rows: readonly ReplyModelRow[], windows: readonly ReplyWindow[]): ReplyModels[] {
  const found = new Map<string, ReplyModels>();
  for (const { message, model, connection, limited } of rows) {
    const one = found.get(message) ?? { message, used: [], limited: [] };
    if (limited) one.limited = [...new Set([...one.limited, model])].sort();
    else one.used = [...one.used, { model, connection }].sort(byModel);
    found.set(message, one);
  }
  return windows.flatMap((window) => {
    const one = found.get(window.message);
    return one === undefined || one.used.length === 0 ? [] : [one];
  });
}

export async function replyModelsOf(db: Database, row: ChatRow, rows: readonly MessageRow[], now: number): Promise<ReplyModels[]> {
  try {
    const windows = replyWindows(rows, now);
    return gathered(await replyModels(db, row.owner, row.agent, row.id, windows), windows);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: the models that answered each reply could not be read, so the chat shows without them');
    return [];
  }
}
