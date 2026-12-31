import { ApiError } from '@metro-labs/http/api-error';
import { messagesOf } from '../db/chats.js';
import { withTitles } from './links.js';
import { chatMessages, chatPeople, openChat, type Caller, type ChatPage, type ChatsDeps } from './read.js';

export async function readEarlier(deps: ChatsDeps, caller: Caller, id: string, url: string): Promise<Pick<ChatPage, 'messages' | 'people'> & { chat: string }> {
  const before = Number(/[?&]before=([1-9]\d{0,8})(?:&|$)/.exec(url)?.[1]);
  if (!Number.isInteger(before)) throw new ApiError('before must be a positive message sequence number', 400);
  const { keys, row, seats } = await openChat(deps, caller, id);
  const db = deps.db();
  const { messages: stored } = chatMessages(keys, row, await messagesOf(db, row.id, before), true);
  const messages = await withTitles(db, keys, { owner: row.owner, user: caller.session.userId }, stored);
  return { chat: row.id, messages, people: await chatPeople(deps, row, seats, messages) };
}
