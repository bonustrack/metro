import { chatReplyOf, clip, TOOL_TEXT_MAX, type ChatPart, type ToolPart } from '@metro-labs/core/chat';
import { startedPart, startedWorkerOf } from '@metro-labs/core/chat-workers';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { openSecret } from '@metro-labs/connectors/secrets';
import { workerOf, workersAmong, type ChatWorkerFacts } from '../db/chat-workers.js';
import type { ChatRow } from '../db/chats.js';
import type { Database } from '../db/client.js';
import type { ChatKeys, MessageView } from './model.js';

export const workerPlace = (chat: string, worker: string, what: 'facts' | 'reply'): string => `${chat}/worker/${worker}/${what}`;

const CUT_SHORT = 'It stopped before it could write a report.';

const count = (raw: unknown): number | undefined => (typeof raw === 'number' && raw > 0 ? raw : undefined);
const text = (raw: unknown): string => (typeof raw === 'string' ? raw : '');

type Ended = Pick<ToolPart, 'result' | 'ok' | 'since' | 'steps' | 'tokens'>;

const RUNS_MAX_MS = 24 * 60 * 60_000;

const runningSince = ({ state, startedAt }: ChatWorkerFacts, now: number): Pick<Ended, 'since'> => (state === 'running' && now - startedAt < RUNS_MAX_MS ? { since: startedAt } : {});

function endedOf(keys: ChatKeys, owner: string, row: ChatWorkerFacts, now: number): Ended | null {
  try {
    const raw = openSecret(keys.seal, owner, workerPlace(row.chat, row.id, 'facts'), row.facts, 'chat');
    if (!isRecord(raw)) return null;
    const steps = count(raw.steps);
    const tokens = count(raw.tokens);
    const said = [text(raw.result), text(raw.error)].filter((one) => one !== '').join('\n\n');
    const over = row.state === 'done' || row.state === 'error';
    return { result: over ? clip(said === '' ? CUT_SHORT : said, TOOL_TEXT_MAX) : null, ok: over ? row.state === 'done' : null, ...runningSince(row, now), ...(steps === undefined ? {} : { steps }), ...(tokens === undefined ? {} : { tokens }) };
  } catch (err) {
    log.warn({ chat: row.chat, worker: row.id, err: errMsg(err) }, 'chats: a worker could not be opened');
    return null;
  }
}

const startedIn = (view: MessageView): string[] => (view.reply?.parts ?? []).flatMap((part) => startedWorkerOf(part) ?? []);

const dressed = (part: ChatPart, ends: ReadonlyMap<string, Ended>): ChatPart => {
  const id = startedWorkerOf(part);
  return id === null ? part : { ...startedPart(part), ...ends.get(id) };
};

export async function withWorkers(db: Database, keys: ChatKeys, owner: string, views: MessageView[], now = Date.now()): Promise<MessageView[]> {
  const [first] = views;
  const ids = [...new Set(views.flatMap(startedIn))];
  if (first === undefined || ids.length === 0) return views;
  const ends = new Map<string, Ended>();
  for (const row of await workersAmong(db, owner, ids)) {
    const ended = endedOf(keys, owner, row, now);
    if (ended !== null) ends.set(row.id, ended);
  }
  return views.map((view) => (startedIn(view).length === 0 || view.reply === null ? view : { ...view, reply: { ...view.reply, parts: view.reply.parts.map((part) => dressed(part, ends)) } }));
}

export async function chatWorkerSteps(db: Database, seal: Buffer, chat: ChatRow, worker: string): Promise<ChatPart[] | null> {
  const row = await workerOf(db, chat.id, worker);
  if (row === null) return null;
  return chatReplyOf(openSecret(seal, chat.owner, workerPlace(chat.id, worker, 'reply'), row.reply, 'chat'))?.parts ?? null;
}
