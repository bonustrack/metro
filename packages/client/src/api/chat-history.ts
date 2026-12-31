import { builtInDaemon } from '../auth/daemon.js';
import { isRecord } from '../read.js';
import { peopleOf, toChatMessage, type ChatPage } from './chats.js';
import { call } from './client.js';

export type ChatHistory = Pick<ChatPage, 'messages' | 'people'>;

export async function fetchEarlierMessages(chat: string, before: number, signal?: AbortSignal): Promise<ChatHistory> {
  const body = await call({ method: 'GET', base: `${builtInDaemon()}/api/chats/${chat}/messages?before=${String(before)}`, signal });
  if (!isRecord(body) || body.chat !== chat || !Array.isArray(body.messages) || !Array.isArray(body.people)) throw new Error('metro.box returned an unexpected answer.');
  const messages = body.messages.map(toChatMessage);
  let previous = 0;
  for (const { seq } of messages) {
    if (!Number.isSafeInteger(seq) || seq <= previous || seq >= before) throw new Error('metro.box returned messages out of order.');
    previous = seq;
  }
  return { messages, people: peopleOf(body.people) };
}
