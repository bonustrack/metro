import { fitReply, type ChatReply } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import type { Turn } from './turn.js';

const DELIVERY_MS = 10 * 60_000;
const PAUSE_FIRST_MS = 3_000;
const PAUSE_MAX_MS = 60_000;

export interface SavedReply {
  chat: string;
  message: string;
  answers: string[];
  reply: ChatReply;
}

export interface SavedPost {
  chat: string;
  id: string;
  after: string;
  reply: ChatReply;
}

export interface DeliveryDeps {
  post: (saved: SavedReply) => Promise<void>;
  followUp?: (saved: SavedPost) => Promise<void>;
  run?: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  refused?: (err: unknown) => boolean;
  gone?: (err: unknown) => boolean;
  limited?: (err: unknown) => boolean;
  now: () => number;
  pause?: (ms: number) => Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function save(turn: Turn, reply: ChatReply, deps: DeliveryDeps): Promise<void> {
  if (turn.kind === 'reply') await deps.post({ chat: turn.chat, message: turn.id, answers: turn.answers, reply });
  else if (deps.followUp === undefined) throw new Error('this box cannot post a message by itself');
  else await deps.followUp({ chat: turn.chat, id: turn.id, after: turn.after, reply });
}

export interface Saved {
  saved: boolean;
  gone: boolean;
  limited: boolean;
}

function finalFailure(err: unknown, deps: DeliveryDeps, label: string, attempt: number, late: boolean): Saved | null {
  if (deps.limited?.(err) === true) return { saved: false, gone: false, limited: true };
  const refused = deps.refused?.(err) === true;
  log.warn({ err: errMsg(err), turn: label, attempt, refused }, 'chat: metro.box did not take the reply');
  return refused || late ? { saved: false, gone: refused && deps.gone?.(err) === true, limited: false } : null;
}

export async function retrySave(write: () => Promise<void>, label: string, deps: DeliveryDeps): Promise<Saved> {
  const deadline = deps.now() + DELIVERY_MS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await write();
      return { saved: true, gone: false, limited: false };
    } catch (err) {
      const wait = Math.min(PAUSE_FIRST_MS * 2 ** (attempt - 1), PAUSE_MAX_MS);
      const final = finalFailure(err, deps, label, attempt, deps.now() + wait > deadline);
      if (final !== null) return final;
      await (deps.pause ?? sleep)(wait);
    }
  }
}

export async function deliverReply(turn: Turn, deps: DeliveryDeps): Promise<Saved> {
  const done = await retrySave(() => save(turn, fitReply(turn.reply()), deps), turn.id, deps);
  turn.delivered(done.saved, deps.now());
  return done;
}

export function inOrder(saves: Map<string, Promise<void>>, key: string, step: () => Promise<void>): void {
  const run = (saves.get(key) ?? Promise.resolve()).then(step).catch((err: unknown) => {
    log.warn({ err: errMsg(err), turn: key }, 'chat: a save could not finish');
  });
  saves.set(key, run);
  run
    .then(() => {
      if (saves.get(key) === run) saves.delete(key);
    })
    .catch((err: unknown) => {
      log.warn({ err: errMsg(err), turn: key }, 'chat: a save could not be tracked');
    });
}
