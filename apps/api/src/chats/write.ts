import { CHAT_TITLE_MAX, type ChatEvent } from '@metro-labs/core/chat';
import { isAside, mentionsIn } from '@metro-labs/core/chat-mentions';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import {
  adminsAmong,
  appendMessage,
  deleteChat,
  messageOf,
  peopleOf,
  pinsOf,
  replyOf,
  setMembers,
  orderPins,
  setPinned,
  setPlace,
  touchChat,
  updateChat,
  WAITING_MAX,
  type ChatPlace,
  type ChatRow,
  type ChatShared,
} from '../db/chats.js';
import { dropChatSessions } from '../db/agent-sessions.js';
import { tagsOfChat } from '../db/chat-tags.js';
import type { Database } from '../db/client.js';
import { canManage, chatView, isGroup, messageView, openTitle, sealBody, sealTitle, senderOf, sendTicket, viewTicket, type ChatKeys, type ChatView, type MessageView } from './model.js';
import { contextBefore, mentionable } from './mentions.js';
import { activitiesOf, callerSender, isAdmin, validMembers, openChat, bodyOf, messageInputOf, type Caller, type ChatsDeps, type OpenChat } from './read.js';

function managed(open: OpenChat, caller: Caller): void {
  if (!canManage(open.row, caller.session)) throw new ApiError('Only the person who started this chat or an admin can change it.', 403);
}

function sharedOf(value: unknown): ChatShared | undefined {
  if (value === undefined) return undefined;
  if (value === 'private' || value === 'organization') return value;
  throw new ApiError('shared must be private or organization', 400);
}

export function chatTitleOf(value: unknown): string {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (title === '' || title.length > CHAT_TITLE_MAX) throw new ApiError(`title must be 1 to ${String(CHAT_TITLE_MAX)} characters`, 400);
  return title;
}

const titleOf = (value: unknown): string | undefined => (value === undefined ? undefined : chatTitleOf(value));

export async function noteEvent(db: Database, keys: ChatKeys, chat: ChatRow, event: ChatEvent, author: string | null, at: number): Promise<void> {
  const id = newId();
  const body = sealBody(keys, chat.owner, chat.id, id, event);
  await appendMessage(db, { id, chat: chat.id, role: 'event', author, replyTo: null, answeredBy: null, body, at }).catch((err: unknown) => {
    log.warn({ chat: chat.id, kind: event.kind, err: errMsg(err) }, 'chats: the line saying what changed could not be kept');
  });
}

export const noteRename = (db: Database, keys: ChatKeys, chat: ChatRow, title: string, author: string | null, at: number): Promise<void> => noteEvent(db, keys, chat, { kind: 'renamed', title }, author, at);

interface ChatChange {
  title: string | undefined;
  shared: ChatShared | undefined;
  members: readonly string[] | undefined;
}

function changesOf(open: OpenChat, { title, shared, members }: ChatChange): ChatEvent[] {
  const events: ChatEvent[] = [];
  if (title !== undefined && title !== openTitle(open.keys, open.row)) events.push({ kind: 'renamed', title });
  const added = (members ?? open.members).filter((user) => !open.members.includes(user));
  const removed = members === undefined ? [] : open.members.filter((user) => !members.includes(user));
  if (added.length + removed.length > 0) events.push({ kind: 'members', added, removed });
  if (shared !== undefined && shared !== open.row.shared) events.push({ kind: 'shared', shared });
  return events;
}

async function noteChanges(db: Database, open: OpenChat, change: ChatChange, author: string, at: number): Promise<void> {
  for (const event of changesOf(open, change)) await noteEvent(db, open.keys, open.row, event, author, at);
}

export async function changeChat(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown): Promise<{ chat: ChatView }> {
  const open = await openChat(deps, caller, rawId);
  managed(open, caller);
  const input = isRecord(body) ? body : {};
  const title = titleOf(input.title);
  const shared = sharedOf(input.shared);
  const members = input.members === undefined ? undefined : await validMembers(deps, caller.owner, open.row.createdBy, input.members, open.members);
  const now = deps.now();
  const sealed = title === undefined ? {} : { title: sealTitle(open.keys, caller.owner, open.row.id, title) };
  await updateChat(deps.db(), open.row.id, { ...sealed, ...(shared === undefined ? {} : { shared }) });
  if (members !== undefined) await setMembers(deps.db(), open.row.id, members, caller.session.userId, now);
  await noteChanges(deps.db(), open, { title, shared, members }, caller.session.userId, now);
  log.info({ chat: open.row.id, by: caller.session.userId, shared, members: members?.length, renamed: title !== undefined }, 'chats: a chat changed');
  const row = { ...open.row, ...sealed, ...(shared === undefined ? {} : { shared }) };
  const pinned = (await pinsOf(deps.db(), caller.session.userId, [row.id])).has(row.id);
  const activity = (await activitiesOf(deps, caller.session.userId, [row])).get(row.id) ?? null;
  return { chat: chatView(open.keys, row, caller.session, members ?? open.members, pinned, activity, await tagsOfChat(deps.db(), row.id)) };
}

export async function removeChat(deps: ChatsDeps, caller: Caller, rawId: string): Promise<{ deleted: boolean }> {
  const open = await openChat(deps, caller, rawId);
  managed(open, caller);
  const now = deps.now();
  const { deleted, sessions } = await deps.db().transaction(async (tx) => {
    const gone = await deleteChat(tx, open.row.id);
    return { deleted: gone, sessions: gone ? await dropChatSessions(tx, open.row.id, now) : 0 };
  });
  log.info({ chat: open.row.id, by: caller.session.userId, sessions }, 'chats: a chat was deleted');
  return { deleted };
}

export async function pinChat(deps: ChatsDeps, caller: Caller, rawId: string, pinned: boolean): Promise<{ pinned: boolean }> {
  const open = await openChat(deps, caller, rawId);
  await setPinned(deps.db(), caller.session.userId, open.row.id, pinned, deps.now());
  return { pinned };
}

const PLACE_PARTS = 1000;

function placeIn(raw: unknown): ChatPlace | null {
  const message = isRecord(raw) ? raw.message : undefined;
  const part = isRecord(raw) && raw.part !== undefined ? raw.part : 0;
  if (message === null) return null;
  const id = parseId(message);
  if (id === null || typeof part !== 'number' || !Number.isInteger(part) || part < 0 || part > PLACE_PARTS) throw new ApiError(`a place is {message: null}, or a message id of this chat with a part from 0 to ${String(PLACE_PARTS)}`, 400);
  return { message: id, part };
}

export async function placeChat(deps: ChatsDeps, caller: Caller, rawId: string, raw: unknown): Promise<{ place: ChatPlace | null }> {
  const open = await openChat(deps, caller, rawId);
  const place = placeIn(raw);
  if (place !== null && (await messageOf(deps.db(), open.row.id, place.message)) === null) throw new ApiError('that message is not in this chat', 400);
  await setPlace(deps.db(), open.row.id, caller.session.userId, place);
  return { place };
}

const PINS_MAX = 200;

function pinOrderOf(raw: unknown): string[] {
  const list: unknown = isRecord(raw) ? raw.chats : undefined;
  const ids = Array.isArray(list) && list.length <= PINS_MAX ? list.map(parseId) : null;
  if (ids === null || ids.some((id) => id === null) || new Set(ids).size !== ids.length) throw new ApiError(`chats must be at most ${String(PINS_MAX)} pinned chat ids, in their new order`, 400);
  return ids.filter((id): id is string => id !== null);
}

export async function orderPinnedChats(deps: ChatsDeps, caller: Caller, raw: unknown): Promise<{ chats: string[] }> {
  const order = pinOrderOf(raw);
  await orderPins(deps.db(), caller.session.userId, order);
  return { chats: order };
}

const contextOf = async (deps: ChatsDeps, caller: Caller, open: OpenChat) => ({
  chat: open.row,
  session: caller.session,
  ...(await callerSender(deps, caller)),
  admin: isAdmin(caller),
  group: isGroup(open.row, open.members),
});

interface Sent {
  message: MessageView;
  ticket: string;
  context?: string;
}

const withContext = (context: string | null): { context?: string } => (context === null ? {} : { context });

export async function postMessage(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown): Promise<Sent> {
  const open = await openChat(deps, caller, rawId);
  const input = messageInputOf(body);
  const people = await mentionable(deps.db(), open.row, open.members, caller.session.userId);
  const aside = isAside(input.text, people, open.row.agent);
  const now = deps.now();
  const id = newId();
  const sealed = sealBody(open.keys, caller.owner, open.row.id, id, bodyOf(input, mentionsIn(input.text, people)));
  const row = { id, chat: open.row.id, role: aside ? ('aside' as const) : ('user' as const), author: caller.session.userId, replyTo: null, answeredBy: null, body: sealed, at: now };
  const seq = await appendMessage(deps.db(), row);
  if (seq === null) throw new ApiError(`${String(WAITING_MAX)} messages already wait for the agent in this chat. Wait for its reply, or use Try again on one of them.`, 409);
  const ctx = await contextOf(deps, caller, open);
  const context = aside ? null : await contextBefore(deps.db(), open, seq);
  const sent = aside ? { ...input, text: `\u0000aside:${id}` } : input;
  return { message: messageView(open.keys, caller.owner, { ...row, seq }), ticket: sendTicket(open.keys, ctx, id, sent, now, context), ...withContext(context) };
}

export async function retryTicket(deps: ChatsDeps, caller: Caller, rawId: string, rawMessage: string): Promise<{ ticket: string; context?: string }> {
  const open = await openChat(deps, caller, rawId);
  const id = parseId(rawMessage);
  const message = id === null ? null : await messageOf(deps.db(), open.row.id, id);
  if (message?.role !== 'user') throw new ApiError('no such message', 404);
  if (message.answeredBy !== null || (await replyOf(deps.db(), open.row.id, message.id)) !== null) throw new ApiError('This message already has a reply.', 409);
  const { text, files } = messageView(open.keys, caller.owner, message);
  if (text === null) throw new ApiError('This message could not be read, so it cannot be sent again.', 409);
  const [author] = await peopleOf(deps.db(), [message.author ?? caller.session.userId]);
  await touchChat(deps.db(), open.row.id, deps.now());
  const admins = await adminsAmong(deps.db(), caller.owner, author === undefined ? [] : [author.id]);
  const ctx = { chat: open.row, session: caller.session, author: message.author, ...senderOf(author), admin: author !== undefined && admins.has(author.id), group: isGroup(open.row, open.members) };
  const context = await contextBefore(deps.db(), open, message.seq);
  return { ticket: sendTicket(open.keys, ctx, message.id, { text, files }, deps.now(), context), ...withContext(context) };
}

export async function watchTicket(deps: ChatsDeps, caller: Caller, rawId: string): Promise<{ ticket: string }> {
  const open = await openChat(deps, caller, rawId);
  return { ticket: viewTicket(open.keys, await contextOf(deps, caller, open), deps.now()) };
}
