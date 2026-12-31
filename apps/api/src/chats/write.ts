import { CHAT_TITLE_MAX, type ChatEvent } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { setRoleSeats, setSeats, type ChatAccess, type ChatSeat, type NewSeat, type RoleSeat } from '../db/chat-seats.js';
import { lastMessagesOf } from '../db/chat-last.js';
import { pinsOf, orderPins, setPinned } from '../db/chat-pins.js';
import { keepInside, lockChat, OutsideReaders, setAgents, type AgentsChange } from '../db/chat-agents.js';
import { wakeWaiting } from '../db/chat-runs.js';
import { appendMessage, chatOf, deleteChat, messageOf, updateChat, type ChatRow, type ChatShared } from '../db/chats.js';
import { markSeen, markUnread, setPlace, type ChatPlace } from '../db/chat-reads.js';
import { dropChatSessions } from '../db/agent-sessions.js';
import { tagsOfChat } from '../db/chat-tags.js';
import type { Database } from '../db/client.js';
import { agentsEvent, agentsWanted, budgetOf, ONE_AGENT_OUTSIDE } from './channel.js';
import { canManage, canShareOutside, chatView, openTitle, sealBody, sealTitle, type ChatKeys, type ChatView } from './model.js';
import { activitiesOf, guestEmails, openChat, viewerOf, type Caller, type ChatsDeps, type OpenChat } from './read.js';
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

export async function noteEvent(db: Database, keys: ChatKeys, chat: ChatRow, event: ChatEvent, author: string | null, at: number, agent: string | null = null): Promise<void> {
  const id = newId();
  const body = sealBody(keys, chat.owner, chat.id, id, event);
  await appendMessage(db, { id, chat: chat.id, role: 'event', author, replyTo: null, answeredBy: null, body, at, agent }).catch((err: unknown) => {
    log.warn({ chat: chat.id, kind: event.kind, err: errMsg(err) }, 'chats: the line saying what changed could not be kept');
  });
}

export const noteRename = (db: Database, keys: ChatKeys, chat: ChatRow, title: string, author: string | null, at: number, agent: string | null = null): Promise<void> => noteEvent(db, keys, chat, { kind: 'renamed', title }, author, at, agent);

interface ChatChange {
  title: string | undefined;
  shared: ChatShared | undefined;
  orgAccess: ChatAccess | undefined;
  open: boolean | undefined;
  seats: readonly ChatSeat[];
  roles: readonly RoleSeat[];
  agents: ChatEvent[];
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

function changesOf(open: OpenChat, { title, shared, orgAccess, open: isPublic, seats, roles, agents }: ChatChange): ChatEvent[] {
  const events: ChatEvent[] = [];
  if (title !== undefined && title !== openTitle(open.keys, open.row)) events.push({ kind: 'renamed', title });
  events.push(...seatEvents(open.seats, seats), ...roleEvents(open.roles, roles), ...sharedEvents(open.row, shared ?? open.row.shared, orgAccess ?? open.row.orgAccess));
  if (isPublic !== undefined && isPublic !== open.row.public) events.push({ kind: 'public', on: isPublic });
  return [...events, ...agents];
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

function nextSeats(seats: readonly ChatSeat[], asked: Asked, now: number): ChatSeat[] {
  const invited = seatsAfter(seats, true, asked.guests, now);
  return [...seatsAfter(seats, false, asked.members, now).filter((seat) => !invited.some((guest) => guest.user === seat.user)), ...invited];
}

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
  agents: string[] | undefined;
  budget: number | null | undefined;
}

async function askedOf(deps: ChatsDeps, caller: Caller, open: OpenChat, input: Record<string, unknown>, now: number): Promise<Asked> {
  const agents = await agentsWanted(deps, caller, open, input.agents);
  const next = agents === undefined ? open : { ...open, row: { ...open.row, agents } };
  return {
    agents,
    budget: budgetOf(input.budget),
    title: titleOf(input.title),
    shared: sharedOf(input.shared),
    orgAccess: orgAccessOf(input.orgAccess),
    open: publicOf(input.public),
    members: await memberSeats(deps, next, input),
    guests: await guestSeats(deps, caller, open, input.guests, now),
    roles: await roleSeats(deps, caller, input.roles),
  };
}

async function keepSeats(db: Database, chat: string, asked: Asked, by: string, now: number): Promise<void> {
  if (asked.members !== undefined) await setSeats(db, chat, false, asked.members, by, now);
  if (asked.guests !== undefined) await setSeats(db, chat, true, asked.guests, by, now);
  if (asked.roles !== undefined) await setRoleSeats(db, chat, asked.roles, by, now);
}

type ChatSet = Parameters<typeof updateChat>[2];

async function keepChange(db: Database, chat: string, asked: Asked, set: ChatSet, by: string, now: number): Promise<AgentsChange> {
  try {
    return await db.transaction(async (tx) => {
      await lockChat(tx, chat);
      await updateChat(tx, chat, set);
      await keepSeats(tx, chat, asked, by, now);
      const change = asked.agents === undefined ? { added: [], removed: [] } : await setAgents(tx, chat, asked.agents, by, now);
      if (madeInside(asked)) await keepInside(tx, chat);
      if (asked.budget !== undefined) await wakeWaiting(tx, chat, now);
      return change;
    });
  } catch (err) {
    if (err instanceof OutsideReaders) throw new ApiError(ONE_AGENT_OUTSIDE, 409);
    throw err;
  }
}

const madeInside = (asked: Asked): boolean => asked.agents !== undefined || asked.guests !== undefined || asked.open !== undefined;

function noteChanged(chat: string, by: string, asked: Asked): void {
  log.info({ chat, by, shared: asked.shared, orgAccess: asked.orgAccess, public: asked.open, members: asked.members?.length, guests: asked.guests?.length, roles: asked.roles?.length, agents: asked.agents?.length, budget: asked.budget, renamed: asked.title !== undefined }, 'chats: a chat changed');
}

function tellAgents(deps: ChatsDeps, chat: OpenChat['row'], removed: readonly string[], by: string): void {
  if (removed.length > 0) deps.agents?.halt(chat, removed, by);
  deps.agents?.wake();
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
  const set = given({ title: sealed, shared: asked.shared, orgAccess: asked.orgAccess, public: asked.open, budget: asked.budget });
  const agents = await keepChange(deps.db(), open.row.id, asked, set, by, now);
  const seats = nextSeats(open.seats, asked, now);
  const roles = asked.roles ?? open.roles;
  await noteChanges(deps.db(), open, { ...asked, seats, roles, agents: await agentsEvent(deps.db(), caller.owner, agents) }, by, now);
  tellAgents(deps, open.row, agents.removed, by);
  deps.live?.chat(caller.owner, open.row.id, open);
  noteChanged(open.row.id, by, asked);
  const row = (asked.agents === undefined ? null : await chatOf(deps.db(), caller.owner, open.row.id)) ?? { ...open.row, ...set };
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
