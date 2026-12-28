import { CHAT_TITLE_MAX, type ChatEvent } from '@metro-labs/core/chat';
import { isAside, mentionsIn } from '@metro-labs/core/chat-mentions';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { setRoleSeats, setSeats, type ChatAccess, type ChatSeat, type NewSeat, type RoleSeat } from '../db/chat-seats.js';
import {
  adminsAmong,
  appendMessage,
  deleteChat,
  lastMessagesOf,
  messageOf,
  peopleOf,
  pinsOf,
  replyOf,
  orderPins,
  setPinned,
  touchChat,
  updateChat,
  WAITING_MAX,
  type ChatRow,
  type ChatShared,
} from '../db/chats.js';
import { markSeen, markUnread, setPlace, type ChatPlace } from '../db/chat-reads.js';
import { dropChatSessions } from '../db/agent-sessions.js';
import { tagsOfChat } from '../db/chat-tags.js';
import type { Database } from '../db/client.js';
import { canManage, canShareOutside, chatView, isGroup, messageView, openTitle, pageTickets, sealBody, sealTitle, senderOf, sendTicket, type ChatKeys, type ChatView, type MessageView, type PageTickets } from './model.js';
import { contextBefore, mentionable, wordsOnly } from './mentions.js';
import { activitiesOf, callerSender, guestEmails, isAdmin, openChat, bodyOf, messageInputOf, viewerOf, writable, type Caller, type ChatsDeps, type MessageInput, type OpenChat } from './read.js';
import { guestSeats, memberSeats, orgAccessOf, roleSeats } from './sharing.js';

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
  orgAccess: ChatAccess | undefined;
  open: boolean | undefined;
  seats: readonly ChatSeat[];
  roles: readonly RoleSeat[];
}

function seatEvents(before: readonly ChatSeat[], after: readonly ChatSeat[]): ChatEvent[] {
  const was = new Map(before.map((seat) => [seat.user, seat.access]));
  const now = new Map(after.map((seat) => [seat.user, seat.access]));
  const added = after.filter((seat) => !was.has(seat.user)).map((seat) => seat.user);
  const removed = before.filter((seat) => !now.has(seat.user)).map((seat) => seat.user);
  const moved = after.filter((seat) => was.has(seat.user) && was.get(seat.user) !== seat.access);
  const readers = moved.filter((seat) => seat.access === 'read').map((seat) => seat.user);
  const writers = moved.filter((seat) => seat.access === 'write').map((seat) => seat.user);
  return [...(added.length + removed.length > 0 ? [{ kind: 'members' as const, added, removed }] : []), ...(moved.length > 0 ? [{ kind: 'access' as const, readers, writers }] : [])];
}

function roleEvents(before: readonly RoleSeat[], after: readonly RoleSeat[]): ChatEvent[] {
  const was = new Map(before.map((seat) => [seat.role, seat.access]));
  const kept = new Set(after.map((seat) => seat.role));
  const moved = after.filter((seat) => was.get(seat.role) !== seat.access);
  const readers = moved.filter((seat) => seat.access === 'read').map((seat) => seat.name);
  const writers = moved.filter((seat) => seat.access === 'write').map((seat) => seat.name);
  const removed = before.filter((seat) => !kept.has(seat.role)).map((seat) => seat.name);
  return readers.length + writers.length + removed.length === 0 ? [] : [{ kind: 'roles', readers, writers, removed }];
}

function sharedEvents(row: ChatRow, shared: ChatShared, access: ChatAccess): ChatEvent[] {
  const open = shared === 'organization';
  if (shared === row.shared && (!open || access === row.orgAccess)) return [];
  return [{ kind: 'shared', shared, ...(open && access === 'read' ? { access: 'read' as const } : {}) }];
}

function changesOf(open: OpenChat, { title, shared, orgAccess, open: isPublic, seats, roles }: ChatChange): ChatEvent[] {
  const events: ChatEvent[] = [];
  if (title !== undefined && title !== openTitle(open.keys, open.row)) events.push({ kind: 'renamed', title });
  events.push(...seatEvents(open.seats, seats), ...roleEvents(open.roles, roles), ...sharedEvents(open.row, shared ?? open.row.shared, orgAccess ?? open.row.orgAccess));
  if (isPublic !== undefined && isPublic !== open.row.public) events.push({ kind: 'public', on: isPublic });
  return events;
}

async function noteChanges(db: Database, open: OpenChat, change: ChatChange, author: string, at: number): Promise<void> {
  for (const event of changesOf(open, change)) await noteEvent(db, open.keys, open.row, event, author, at);
}

function publicOf(value: unknown): boolean | undefined {
  if (value === undefined || typeof value === 'boolean') return value;
  throw new ApiError('public must be true or false', 400);
}

function outside(caller: Caller, input: Record<string, unknown>): void {
  if ((input.guests !== undefined || input.public !== undefined) && !canShareOutside(caller.session)) throw new ApiError('Only an admin of the organization shares a chat outside it.', 403);
}

const seatsAfter = (seats: readonly ChatSeat[], guest: boolean, next: readonly NewSeat[] | undefined, now: number): ChatSeat[] => {
  if (next === undefined) return seats.filter((seat) => seat.guest === guest);
  const held = new Map(seats.map((seat) => [seat.user, seat]));
  return next.map((seat) => ({ ...seat, guest, addedAt: held.get(seat.user)?.addedAt ?? now }));
};

const given = <T extends Record<string, unknown>>(values: T): Partial<{ [K in keyof T]: Exclude<T[K], undefined> }> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<{ [K in keyof T]: Exclude<T[K], undefined> }>;

interface Asked {
  title: string | undefined;
  shared: ChatShared | undefined;
  orgAccess: ChatAccess | undefined;
  open: boolean | undefined;
  members: NewSeat[] | undefined;
  guests: NewSeat[] | undefined;
  roles: RoleSeat[] | undefined;
}

async function askedOf(deps: ChatsDeps, caller: Caller, open: OpenChat, input: Record<string, unknown>, now: number): Promise<Asked> {
  return {
    title: titleOf(input.title),
    shared: sharedOf(input.shared),
    orgAccess: orgAccessOf(input.orgAccess),
    open: publicOf(input.public),
    members: await memberSeats(deps, caller, open, input),
    guests: await guestSeats(deps, caller, open, input.guests, now),
    roles: await roleSeats(deps, caller, input.roles),
  };
}

async function keepSeats(db: Database, chat: string, asked: Asked, by: string, now: number): Promise<void> {
  if (asked.members !== undefined) await setSeats(db, chat, false, asked.members, by, now);
  if (asked.guests !== undefined) await setSeats(db, chat, true, asked.guests, by, now);
  if (asked.roles !== undefined) await setRoleSeats(db, chat, asked.roles, by, now);
}

export async function changeChat(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown): Promise<{ chat: ChatView }> {
  const open = await openChat(deps, caller, rawId);
  managed(open, caller);
  const input = isRecord(body) ? body : {};
  outside(caller, input);
  const now = deps.now();
  const by = caller.session.userId;
  const asked = await askedOf(deps, caller, open, input, now);
  const sealed = asked.title === undefined ? undefined : sealTitle(open.keys, caller.owner, open.row.id, asked.title);
  const set = given({ title: sealed, shared: asked.shared, orgAccess: asked.orgAccess, public: asked.open });
  await updateChat(deps.db(), open.row.id, set);
  await keepSeats(deps.db(), open.row.id, asked, by, now);
  const invited = seatsAfter(open.seats, true, asked.guests, now);
  const seats = [...seatsAfter(open.seats, false, asked.members, now).filter((seat) => !invited.some((guest) => guest.user === seat.user)), ...invited];
  const roles = asked.roles ?? open.roles;
  await noteChanges(deps.db(), open, { ...asked, seats, roles }, by, now);
  deps.live?.chat(caller.owner, open.row.id, open);
  log.info({ chat: open.row.id, by, shared: asked.shared, orgAccess: asked.orgAccess, public: asked.open, members: asked.members?.length, guests: asked.guests?.length, roles: asked.roles?.length, renamed: asked.title !== undefined }, 'chats: a chat changed');
  const row = { ...open.row, ...set };
  const pinned = (await pinsOf(deps.db(), by, [row.id])).has(row.id);
  const activity = (await activitiesOf(deps, by, [row])).get(row.id) ?? null;
  return { chat: chatView(open.keys, row, viewerOf(caller, open.access), { seats, roles, emails: await guestEmails(deps, seats), pinned, activity, tags: await tagsOfChat(deps.db(), row.id) }) };
}

export async function removeChat(deps: ChatsDeps, caller: Caller, rawId: string): Promise<{ deleted: boolean }> {
  const open = await openChat(deps, caller, rawId);
  managed(open, caller);
  const now = deps.now();
  const { deleted, sessions } = await deps.db().transaction(async (tx) => {
    const gone = await deleteChat(tx, open.row.id);
    return { deleted: gone, sessions: gone ? await dropChatSessions(tx, open.row.id, now) : 0 };
  });
  deps.live?.chat(caller.owner, open.row.id, open);
  log.info({ chat: open.row.id, by: caller.session.userId, sessions }, 'chats: a chat was deleted');
  return { deleted };
}

export async function pinChat(deps: ChatsDeps, caller: Caller, rawId: string, pinned: boolean): Promise<{ pinned: boolean }> {
  const open = await openChat(deps, caller, rawId);
  await setPinned(deps.db(), caller.session.userId, open.row.id, pinned, deps.now());
  deps.live?.person(caller.owner, caller.session.userId);
  return { pinned };
}

export async function markChat(deps: ChatsDeps, caller: Caller, rawId: string, unread: boolean): Promise<{ unread: boolean }> {
  const { row } = await openChat(deps, caller, rawId);
  const user = caller.session.userId;
  if (unread) await markUnread(deps.db(), row.id, user);
  else await markSeen(deps.db(), row.id, user, (await lastMessagesOf(deps.db(), [row.id])).get(row.id)?.seq ?? 0);
  deps.live?.person(caller.owner, user);
  return { unread };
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
  deps.live?.person(caller.owner, caller.session.userId);
  return { chats: order };
}

const groupOf = (open: OpenChat): boolean => isGroup(open.row, open.seats.map((seat) => seat.user), open.roles);

const isGuest = (open: OpenChat, user: string | null): boolean => open.seats.some((seat) => seat.guest && seat.user === user);

const contextOf = async (deps: ChatsDeps, caller: Caller, open: OpenChat) => ({
  chat: open.row,
  session: caller.session,
  ...(await callerSender(deps, caller)),
  admin: isAdmin(caller),
  group: groupOf(open),
  guest: caller.guest === true,
});

interface Sent {
  message: MessageView;
  ticket: string;
  context?: string;
}

const withContext = (context: string | null): { context?: string } => (context === null ? {} : { context });

function guestInput(caller: Caller, input: MessageInput): MessageInput {
  if (caller.guest !== true) return input;
  if (input.files.length > 0) throw new ApiError('A guest sends text only, no files.', 400);
  return { ...input, model: null };
}

export async function postMessage(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown): Promise<Sent> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  const input = guestInput(caller, messageInputOf(body));
  const people = caller.guest === true ? [] : await mentionable(deps.db(), open.row, open.members, caller.session.userId, open.roles, open.seats.filter((seat) => seat.guest));
  const words = wordsOnly(input.text);
  const aside = isAside(words, people, open.row.agent);
  const now = deps.now();
  const id = newId();
  const sealed = sealBody(open.keys, caller.owner, open.row.id, id, bodyOf(input, mentionsIn(words, people)));
  const row = { id, chat: open.row.id, role: aside ? ('aside' as const) : ('user' as const), author: caller.session.userId, replyTo: null, answeredBy: null, body: sealed, at: now };
  const seq = await appendMessage(deps.db(), row);
  if (seq === null) throw new ApiError(`${String(WAITING_MAX)} messages already wait for the agent in this chat. Wait for its reply, or use Try again on one of them.`, 409);
  deps.live?.chat(caller.owner, open.row.id);
  const ctx = await contextOf(deps, caller, open);
  const context = aside ? null : await contextBefore(deps.db(), open, seq);
  const sent = aside ? { ...input, text: `\u0000aside:${id}` } : input;
  return { message: messageView(open.keys, caller.owner, { ...row, seq }), ticket: sendTicket(open.keys, ctx, id, sent, now, context), ...withContext(context) };
}

async function retried(deps: ChatsDeps, caller: Caller, chat: string, rawMessage: string): Promise<NonNullable<Awaited<ReturnType<typeof messageOf>>>> {
  const id = parseId(rawMessage);
  const message = id === null ? null : await messageOf(deps.db(), chat, id);
  if (message?.role !== 'user') throw new ApiError('no such message', 404);
  if (caller.guest === true && message.author !== caller.session.userId) throw new ApiError('Only the person who wrote this message, or a member of the organization, can send it again.', 403);
  if (message.answeredBy !== null || (await replyOf(deps.db(), chat, message.id)) !== null) throw new ApiError('This message already has a reply.', 409);
  return message;
}

export async function retryTicket(deps: ChatsDeps, caller: Caller, rawId: string, rawMessage: string): Promise<{ ticket: string; text: string; context?: string }> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  const message = await retried(deps, caller, open.row.id, rawMessage);
  const { text, files, via } = messageView(open.keys, caller.owner, message);
  if (via !== undefined) throw new ApiError('This message came from another chat of the agent. Write here to have the agent answer it.', 409);
  if (text === null) throw new ApiError('This message could not be read, so it cannot be sent again.', 409);
  const [author] = await peopleOf(deps.db(), [message.author ?? caller.session.userId]);
  await touchChat(deps.db(), open.row.id, deps.now());
  const admins = await adminsAmong(deps.db(), caller.owner, author === undefined ? [] : [author.id]);
  const ctx = { chat: open.row, session: caller.session, author: message.author, ...senderOf(author), admin: author !== undefined && admins.has(author.id), group: groupOf(open), guest: caller.guest === true, authorGuest: isGuest(open, message.author) };
  const context = await contextBefore(deps.db(), open, message.seq);
  return { ticket: sendTicket(open.keys, ctx, message.id, { text, files }, deps.now(), context), text, ...withContext(context) };
}

export async function watchTicket(deps: ChatsDeps, caller: Caller, rawId: string): Promise<PageTickets> {
  const open = await openChat(deps, caller, rawId);
  return pageTickets(open.keys, await contextOf(deps, caller, open), open.access, deps.now());
}
