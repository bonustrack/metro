import { chatModelOf, type ChatSender } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import type { TurnInput } from './queue.js';
import type { ChatTurns } from './turns.js';

function senderOf(raw: unknown): ChatSender | null {
  if (!isRecord(raw) || typeof raw.name !== 'string') return null;
  return { name: raw.name, email: typeof raw.email === 'string' ? raw.email : null, ...(raw.admin === true ? { admin: true } : {}) };
}

function inputOf(sent: Record<string, unknown>, author: string, prompt: string): TurnInput | null {
  const id = parseId(sent.message);
  const chat = parseId(sent.target);
  const from = senderOf(sent.sender);
  const via = isRecord(sent.from) && typeof sent.from.chat === 'string' && typeof sent.from.title === 'string' ? { chat: sent.from.chat, title: sent.from.title } : null;
  return id === null || chat === null || from === null || via === null ? null : { id, chat, author, prompt, from, model: chatModelOf(sent.model), via: { ...via, name: from.name } };
}

type Turns = Pick<ChatTurns, 'ready' | 'start' | 'hold'>;

export async function deliverBetween(turns: Turns, sent: Record<string, unknown>, by: string, text: string): Promise<boolean> {
  const input = inputOf(sent, by, text);
  if (input === null) return false;
  try {
    await turns.ready(input.chat);
    turns.start(input);
    return true;
  } catch (err) {
    log.info({ chat: input.chat, turn: input.id, err: errMsg(err) }, 'chat: a message from another chat cannot be answered at once, so it waits');
  }
  try {
    turns.hold(input);
    return true;
  } catch (err) {
    log.warn({ chat: input.chat, turn: input.id, err: errMsg(err) }, 'chat: a message from another chat could not be handed to its session');
    return false;
  }
}
