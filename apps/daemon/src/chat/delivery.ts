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

export interface DeliveryDeps {
  post: (saved: SavedReply) => Promise<void>;
  refused?: (err: unknown) => boolean;
  gone?: (err: unknown) => boolean;
  now: () => number;
  pause?: (ms: number) => Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function deliverReply(turn: Turn, deps: DeliveryDeps): Promise<{ gone: boolean }> {
  const reply = fitReply(turn.reply());
  const deadline = deps.now() + DELIVERY_MS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await deps.post({ chat: turn.chat, message: turn.id, answers: turn.answers, reply });
      turn.delivered(true, deps.now());
      return { gone: false };
    } catch (err) {
      const refused = deps.refused?.(err) === true;
      log.warn({ err: errMsg(err), turn: turn.id, attempt, refused }, 'chat: metro.box did not take the reply');
      const wait = Math.min(PAUSE_FIRST_MS * 2 ** (attempt - 1), PAUSE_MAX_MS);
      if (refused || deps.now() + wait > deadline) {
        turn.delivered(false, deps.now());
        return { gone: refused && deps.gone?.(err) === true };
      }
      await (deps.pause ?? sleep)(wait);
    }
  }
}
