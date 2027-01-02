import { CHAT_FILES_MAX, CHAT_TEXT_MAX, chatFileOf, chatSentModelOf, chatTitleOf, type ChatFile, type SentModel } from '@metro-labs/core/chat';
import { withoutPreview } from '@metro-labs/core/chat-image';
import { CHAT_MENTIONS_MAX, mentionsIn, type ChatMention } from '@metro-labs/core/chat-mentions';
import { CHAT_TAG_MAX, chatTagsChangeOf, NO_CHAT_TAGS, type ChatTags } from '@metro-labs/core/chat-tags';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { mayUseAgent, usersReachingAgents } from '@metro-labs/connectors/db/agent-access';
import { chatModels, chatSpend, type ChatModelRow } from '@metro-labs/connectors/db/model-calls';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatSigner } from '@metro-labs/http/chat-ticket';
import type { Session } from '@metro-labs/http/user-token';
import { projectTag, TagLimit, tagsOfChat, tagsOfChats } from '../db/chat-tags.js';
import { lastMessageBodiesOf } from '../db/chat-previews.js';
import type { Database } from '../db/client.js';
import {
  emailsOf,
  reachIn,
  rolesHeld,
  roleSeatsOf,
  seatsOf,
  signedInSince,
  type ChatAccess,
  type ChatSeat,
  type RoleSeat,
} from '../db/chat-seats.js';
import { lastMessagesOf, type LastMessage } from '../db/chat-last.js';
import { membersAmong, peopleOf, type Person } from '../db/chat-people.js';
import { pinsOf } from '../db/chat-pins.js';
import { CHAT_MEMBERS_MAX, CHATS_PER_PERSON_MAX, chatAgentOf, chatsStartedBy, chatOf, insertChat, messagesOf, visibleChats, type ChatRow, type MessageRow } from '../db/chats.js';
import { markSeen, placeOf, seenOf, type ChatPlace, type Seen } from '../db/chat-reads.js';
import { messagesBetween } from '../db/chat-window.js';
import type { LiveNotices } from '../live/notices.js';
import { channelOf, type ChannelView } from './channel-view.js';
import { withTitles } from './links.js';
import { mentionable, wordsOnly } from './mentions.js';
import { replyModelsOf, type ReplyModels } from './reply-models.js';
import {
  chatKeysOf,
  chatView,
  guestAccess,
  isGroup,
  lastMessagePreview,
  memberAccess,
  messageView,
  openTitle,
  sealBody,
  sealTitle,
  senderOf,
  pageTickets,
  sendTicket,
  type ChatActivity,
  type ChatKeys,
  type ChatView,
  type MessageView,
  type PageTickets,
  type Viewer,
} from './model.js';

export interface AgentsHook {
  wake: () => void;
  halt: (chat: ChatRow, agents: readonly string[], by: string) => void;
  held: (chat: ChatRow, agents: readonly string[], message: string, by: Caller) => Promise<'yes' | 'no' | 'unsure'>;
}

export interface ChatsDeps {
  db: () => Database;
  seal: () => Buffer | null;
  signer: () => ChatSigner | null;
  now: () => number;
  live?: LiveNotices;
  agents?: AgentsHook;
}

export interface Caller {
  session: Session;
  owner: string;
  guest?: true;
}

export interface OpenChat {
  row: ChatRow;
  members: string[];
  seats: ChatSeat[];
  roles: RoleSeat[];
  access: ChatAccess;
  keys: ChatKeys;
}

export const viewerOf = (caller: Caller, access: ChatAccess): Viewer => ({ session: caller.session, access, guest: caller.guest === true });

export const insideOf = (seats: readonly ChatSeat[]): string[] => seats.filter((seat) => !seat.guest).map((seat) => seat.user);

export const guestEmails = (deps: ChatsDeps, seats: readonly ChatSeat[]): Promise<Map<string, string>> => emailsOf(deps.db(), seats.filter((seat) => seat.guest).map((seat) => seat.user));

export const keysOf = (deps: ChatsDeps): ChatKeys => chatKeysOf(deps.seal(), deps.signer());

const NOT_FOUND = (): ApiError => new ApiError('no such chat', 404);

export async function openChat(deps: ChatsDeps, caller: Caller, rawId: string): Promise<OpenChat> {
  const id = parseId(rawId);
  if (id === null) throw NOT_FOUND();
  const keys = keysOf(deps);
  const row = await chatOf(deps.db(), caller.owner, id);
  if (row === null) throw NOT_FOUND();
  const reach = await reachIn(deps.db(), row, caller.session.userId);
  const access = caller.guest === true ? guestAccess(caller.session.userId, reach.seats) : memberAccess(row, caller.session.userId, reach);
  if (access === null) throw NOT_FOUND();
  return { row, members: insideOf(reach.seats), seats: reach.seats, roles: reach.roles, access, keys };
}

export function writable(open: OpenChat): void {
  if (open.access !== 'write') throw new ApiError('You can read this chat, not write in it.', 403);
}

export interface MessageInput {
  text: string;
  files: ChatFile[];
  model: SentModel | null;
}

function newFilesOf(value: unknown): ChatFile[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CHAT_FILES_MAX) throw new ApiError(`files must be a list of at most ${String(CHAT_FILES_MAX)}`, 400);
  return value.map((raw) => {
    const file = chatFileOf({ ...(isRecord(raw) ? raw : {}), id: newId() });
    if (file === null) throw new ApiError('each file needs a name and a size of at most 64 MB', 400);
    return withoutPreview(file);
  });
}

export function messageInputOf(body: unknown): MessageInput {
  const files = newFilesOf(isRecord(body) ? body.files : undefined);
  const text = isRecord(body) && typeof body.text === 'string' ? body.text.trim() : '';
  if (text === '' && files.length === 0) throw new ApiError('text must not be empty', 400);
  if (text.length > CHAT_TEXT_MAX) throw new ApiError(`text must be at most ${String(CHAT_TEXT_MAX)} characters`, 400);
  return { text, files, model: chatSentModelOf(isRecord(body) ? body.model : null) };
}

export const bodyOf = (input: MessageInput, mentions: readonly ChatMention[] = []): Record<string, unknown> => ({
  text: input.text,
  ...(input.files.length === 0 ? {} : { files: input.files }),
  ...(input.model === null ? {} : { model: input.model }),
  ...(mentions.length === 0 ? {} : { mentions: mentions.slice(0, CHAT_MENTIONS_MAX) }),
});

export async function reachable(deps: ChatsDeps, owner: string, agents: readonly string[], added: readonly string[]): Promise<void> {
  const allowed = await usersReachingAgents(deps.db(), owner, agents, added);
  const without = added.filter((user) => !allowed.has(user));
  if (without.length === 0) return;
  const names = (await peopleOf(deps.db(), without)).map((person) => senderOf(person).name).join(', ');
  throw new ApiError(`No access to this agent: ${names}. An admin gives it on the agent's Access tab.`, 403);
}

export async function validMembers(deps: ChatsDeps, { owner, agents, createdBy: creator }: Pick<ChatRow, 'owner' | 'agents' | 'createdBy'>, value: unknown, kept: readonly string[] = []): Promise<string[]> {
  if (!Array.isArray(value) || value.length > CHAT_MEMBERS_MAX || !value.every((user): user is string => typeof user === 'string')) throw new ApiError(`members must be a list of at most ${String(CHAT_MEMBERS_MAX)} user ids`, 400);
  const wanted = [...new Set(value)].filter((user) => user !== creator);
  const known = await membersAmong(deps.db(), owner, wanted);
  if (wanted.some((user) => !known.has(user) && !kept.includes(user))) throw new ApiError('every member must belong to this organization', 400);
  await reachable(deps, owner, agents, wanted.filter((user) => known.has(user) && !kept.includes(user)));
  return wanted.filter((user) => known.has(user));
}

export const isAdmin = (caller: Caller): boolean => caller.guest !== true && caller.session.role === 'admin';

export async function callerSender(deps: ChatsDeps, caller: Caller): Promise<{ name: string; email: string | null }> {
  const [person] = await peopleOf(deps.db(), [caller.session.userId]);
  return senderOf(person);
}

const WORKING_MS = 130 * 60_000;

export const ALL_SEEN: Seen = { seq: Number.MAX_SAFE_INTEGER, unread: false };
const NONE_SEEN: Seen = { seq: 0, unread: false };

export function activityOf(last: LastMessage | undefined, seen: Seen, now: number, row: Pick<ChatRow, 'updatedAt' | 'workersUntil'>): ChatActivity {
  if (last !== undefined && (seen.unread || last.replied > seen.seq)) return 'unread';
  if (row.workersUntil !== null && row.workersUntil > now) return 'working';
  if (last === undefined || last.waiting === null) return null;
  return now - Math.max(last.waiting, row.updatedAt) < WORKING_MS ? 'working' : null;
}

function repliedTo(message: MessageRow, rows: readonly MessageRow[]): boolean {
  const replies = Object.values(message.asked ?? {});
  if (replies.length > 1) return !replies.includes(null);
  return message.answeredBy !== null || rows.some((m) => m.replyTo === message.id);
}

export function lastOf(rows: readonly MessageRow[]): LastMessage | undefined {
  const last = rows.findLast((m) => m.role !== 'event');
  if (last === undefined) return undefined;
  const asked = rows.findLast((m) => m.role === 'user' && (m.asked === null || m.asked === undefined || Object.keys(m.asked).length > 0));
  const answered = asked === undefined || repliedTo(asked, rows);
  return { seq: last.seq, replied: rows.findLast((m) => m.role === 'assistant')?.seq ?? 0, at: last.at, waiting: answered ? null : asked.at };
}

const namedIn = (messages: readonly MessageView[]): string[] => messages.flatMap((m) => (m.event?.kind === 'members' ? [...m.event.added, ...m.event.removed] : []));

function withAnswers(rows: readonly MessageRow[], context: readonly MessageRow[] = rows): MessageRow[] {
  const replies = new Map(context.flatMap((m) => (m.role === 'assistant' && m.replyTo !== null ? [[m.replyTo, m.id] as const] : [])));
  return rows.map((m) => (m.role === 'user' && m.answeredBy === null ? { ...m, answeredBy: replies.get(m.id) ?? null } : m));
}

export async function activitiesOf(deps: ChatsDeps, user: string, rows: readonly ChatRow[]): Promise<Map<string, ChatActivity>> {
  const ids = rows.map((row) => row.id);
  const [last, seen] = await Promise.all([lastMessagesOf(deps.db(), ids), seenOf(deps.db(), user, ids)]);
  const now = deps.now();
  return new Map(rows.map((row) => [row.id, activityOf(last.get(row.id), seen.get(row.id) ?? NONE_SEEN, now, row)]));
}

export async function listChats(deps: ChatsDeps, caller: Caller, preview = false): Promise<{ chats: ChatView[] }> {
  const keys = keysOf(deps);
  const rows = await visibleChats(deps.db(), caller.owner, caller.session.userId);
  const ids = rows.map((row) => row.id);
  const user = caller.session.userId;
  const [seats, roles, held, pins, activities, tags, previews] = await Promise.all([
    seatsOf(deps.db(), ids),
    roleSeatsOf(deps.db(), ids),
    rolesHeld(deps.db(), caller.owner, user),
    pinsOf(deps.db(), user, ids),
    activitiesOf(deps, user, rows),
    tagsOfChats(deps.db(), ids),
    preview ? lastMessageBodiesOf(deps.db(), ids) : Promise.resolve(null),
  ]);
  const emails = await guestEmails(deps, [...seats.values()].flat());
  const listed = new Map(rows.map((row) => [row.id, row]));
  const titleOf = (id: string): string | null => {
    const row = listed.get(id);
    return row === undefined ? null : openTitle(keys, row);
  };
  const viewOf = (row: ChatRow): ChatView => {
    const reach = { agent: true, seats: seats.get(row.id) ?? [], roles: roles.get(row.id) ?? [], held };
    const viewer = viewerOf(caller, memberAccess(row, user, reach) ?? 'read');
    const lastMessage = previews === null ? undefined : lastMessagePreview(keys, row, previews.get(row.id), titleOf);
    return chatView(keys, row, viewer, { ...reach, emails, pinned: pins.has(row.id), activity: activities.get(row.id) ?? null, tags: tags.get(row.id) ?? NO_CHAT_TAGS, lastMessage });
  };
  return { chats: rows.map(viewOf) };
}

export interface ChatTitleView extends Pick<ChatView, 'id' | 'agent' | 'title' | 'updatedAt'> {
  agents?: string[];
  project: string | null;
}

export async function listChatTitles(deps: ChatsDeps, caller: Caller): Promise<{ chats: ChatTitleView[] }> {
  const keys = keysOf(deps);
  const rows = await visibleChats(deps.db(), caller.owner, caller.session.userId, CHATS_PER_PERSON_MAX);
  const tags = await tagsOfChats(deps.db(), rows.map((row) => row.id));
  return { chats: rows.map((row) => ({ id: row.id, agent: row.agent, ...(row.agents.length > 1 ? { agents: row.agents } : {}), title: openTitle(keys, row), project: tags.get(row.id)?.project ?? null, updatedAt: row.updatedAt })) };
}

export async function boxAgent(deps: ChatsDeps, caller: Caller, body: unknown): Promise<string> {
  const agent = parseId(isRecord(body) ? body.agent : undefined);
  const row = agent === null ? null : await chatAgentOf(deps.db(), caller.owner, agent);
  if (row === null || !(await mayUseAgent(deps.db(), caller.owner, row.id, caller.session.userId))) throw new ApiError('no such agent', 404);
  if (row.kind !== 'box' || row.host === null) throw new ApiError('Only an agent with a server can chat for now.', 409);
  return row.id;
}

async function projectAtStart(db: Database, caller: Caller, body: unknown, now: number): Promise<string | null> {
  if (!isRecord(body) || body.project === undefined) return null;
  const change = chatTagsChangeOf({ project: body.project });
  if (change === null) throw new ApiError(`project is a name of at most ${String(CHAT_TAG_MAX)} characters or null`, 400);
  if (typeof change.project !== 'string') return null;
  try {
    return await projectTag(db, caller.owner, change.project, caller.session.userId, now);
  } catch (err) {
    if (err instanceof TagLimit) throw new ApiError(`${err.message}. Use one of them.`, 409);
    throw err;
  }
}

export async function createChat(deps: ChatsDeps, caller: Caller, body: unknown): Promise<{ chat: ChatView; message: MessageView; ticket: string }> {
  const keys = keysOf(deps);
  const input = messageInputOf(body);
  const agent = await boxAgent(deps, caller, body);
  if ((await chatsStartedBy(deps.db(), caller.owner, caller.session.userId)) >= CHATS_PER_PERSON_MAX) throw new ApiError(`You have ${String(CHATS_PER_PERSON_MAX)} chats in this organization. Delete some to start a new one.`, 409);
  const now = deps.now();
  const id = newId();
  const messageId = newId();
  const row: ChatRow = { id, owner: caller.owner, agent, agents: [agent], createdBy: caller.session.userId, title: sealTitle(keys, caller.owner, id, chatTitleOf(input.text === '' ? (input.files[0]?.name ?? '') : wordsOnly(input.text))), shared: 'private', orgAccess: 'write', public: false, createdAt: now, updatedAt: now, workersUntil: null, budget: null, stoppedSeq: 0 };
  const members = await validMembers(deps, row, isRecord(body) && body.members !== undefined ? body.members : []);
  const mentions = mentionsIn(wordsOnly(input.text), await mentionable(deps.db(), row, members, caller.session.userId));
  const first = { id: messageId, chat: id, seq: 1, role: 'user' as const, author: caller.session.userId, replyTo: null, answeredBy: null, body: sealBody(keys, caller.owner, id, messageId, bodyOf(input, mentions)), at: now, asked: { [agent]: null } };
  const sender = await callerSender(deps, caller);
  const project = await insertChat(deps.db(), row, first, members, (tx) => projectAtStart(tx, caller, body, now));
  deps.live?.chat(caller.owner, id);
  const tags = project === null ? NO_CHAT_TAGS : await tagsOfChat(deps.db(), id);
  const ctx = { chat: row, session: caller.session, ...sender, admin: isAdmin(caller), group: members.length > 0 };
  const seats = members.map((user) => ({ user, access: 'write' as const, guest: false, addedAt: now }));
  return { chat: chatView(keys, row, viewerOf(caller, 'write'), { seats, roles: [], emails: new Map(), pinned: false, activity: 'working', tags }), message: messageView(keys, caller.owner, first), ticket: sendTicket(keys, ctx, messageId, input, now) };
}

export interface ChatSpend {
  micros: number;
  workers: { id: string; parent: string | null; micros: number }[];
}

export interface ChatPage extends PageTickets {
  chat: ChatView;
  messages: MessageView[];
  people: Person[];
  spend: ChatSpend | null;
  models: ChatModelRow[];
  replyModels: ReplyModels[];
  place: ChatPlace | null;
  channel?: ChannelView;
}

async function modelsOf(deps: ChatsDeps, row: ChatRow): Promise<ChatModelRow[]> {
  try {
    return await chatModels(deps.db(), row.owner, row.agents, row.id);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: the models a chat used could not be read, so the chat shows without them');
    return [];
  }
}

async function spendOf(deps: ChatsDeps, row: ChatRow): Promise<ChatSpend | null> {
  try {
    const rows = await chatSpend(deps.db(), row.owner, row.agents, row.id);
    if (rows.length === 0) return null;
    const workers = rows.flatMap((one) => (one.worker === null ? [] : [{ id: one.worker, parent: one.parent, micros: one.micros }]));
    return { micros: rows.reduce((sum, one) => sum + one.micros, 0), workers };
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: what a chat spent could not be read, so the chat shows without it');
    return null;
  }
}

async function readUpTo(deps: ChatsDeps, caller: Caller, chat: string, newest: MessageRow | undefined): Promise<Seen> {
  if (newest === undefined) return (await seenOf(deps.db(), caller.session.userId, [chat])).get(chat) ?? NONE_SEEN;
  await markSeen(deps.db(), chat, caller.session.userId, newest.seq);
  return { seq: newest.seq, unread: false };
}

export async function chatPeople(deps: ChatsDeps, row: ChatRow, seats: readonly ChatSeat[], messages: readonly MessageView[], extra: readonly string[] = []): Promise<Person[]> {
  const authors = messages.flatMap((m) => (m.author === null ? [] : [m.author]));
  const guests = seats.filter((seat) => seat.guest);
  const [people, arrived] = await Promise.all([peopleOf(deps.db(), [row.createdBy, ...seats.map((seat) => seat.user), ...authors, ...namedIn(messages), ...extra]), signedInSince(deps.db(), guests)]);
  const waiting = new Set(guests.filter((seat) => !arrived.has(seat.user) && !authors.includes(seat.user)).map((seat) => seat.user));
  return people.map((person) => (waiting.has(person.id) ? { ...person, name: null, picture: null } : person));
}

export const withoutEmails = (people: readonly Person[]): Person[] => people.map((person) => ({ ...person, email: null }));

export function chatMessages(keys: ChatKeys, row: ChatRow, all: readonly MessageRow[], events: boolean): { rows: MessageRow[]; messages: MessageView[] } {
  const rows = events ? [...all] : all.filter((m) => m.role !== 'event');
  return { rows, messages: withAnswers(rows).map((m) => messageView(keys, row.owner, m)) };
}

async function insideFacts(deps: ChatsDeps, row: ChatRow, guest: boolean): Promise<Pick<ChatPage, 'spend' | 'models' | 'channel'> & { tags: ChatTags }> {
  if (guest) return { spend: null, models: [], tags: NO_CHAT_TAGS };
  const [spend, models, tags, channel] = await Promise.all([spendOf(deps, row), modelsOf(deps, row), tagsOfChat(deps.db(), row.id), channelOf(deps.db(), row, deps.now())]);
  return { spend, models, tags, ...channel };
}

export interface ChatWindow {
  from: number;
  earlier: (from: number) => Promise<MessageView[]>;
}

const readerOf = (caller: Caller): string | null => (caller.guest === true ? null : caller.session.userId);

async function earlierViews(deps: ChatsDeps, keys: ChatKeys, row: ChatRow, user: string | null, window: readonly MessageRow[], events: boolean, from: number): Promise<MessageView[]> {
  const rows = await messagesBetween(deps.db(), row.id, from, window[0]?.seq ?? 1);
  const shown = events ? rows : rows.filter((m) => m.role !== 'event');
  return withTitles(deps.db(), keys, { owner: row.owner, user }, withAnswers(shown, [...shown, ...window]).map((m) => messageView(keys, row.owner, m)));
}

export async function readChatWindow(deps: ChatsDeps, caller: Caller, rawId: string, seen = true, events = false): Promise<{ page: ChatPage; window: ChatWindow }> {
  const { row, seats, roles, access, keys } = await openChat(deps, caller, rawId);
  const guest = caller.guest === true;
  const [all, pins, { tags, ...facts }, place, emails] = await Promise.all([
    messagesOf(deps.db(), row.id),
    pinsOf(deps.db(), caller.session.userId, [row.id]),
    insideFacts(deps, row, guest),
    placeOf(deps.db(), row.id, caller.session.userId),
    guestEmails(deps, seats),
  ]);
  const { rows, messages: stored } = chatMessages(keys, row, all, events);
  const messages = await withTitles(deps.db(), keys, { owner: row.owner, user: readerOf(caller) }, stored);
  const [people, replyModels] = await Promise.all([chatPeople(deps, row, guest ? [] : seats, messages, [caller.session.userId]), guest ? [] : replyModelsOf(deps.db(), row, all, deps.now())]);
  const me = people.find((person) => person.id === caller.session.userId);
  const ctx = { chat: row, session: caller.session, ...senderOf(me), admin: isAdmin(caller), group: isGroup(row, seats.map((seat) => seat.user), roles), guest };
  const read = await readUpTo(deps, caller, row.id, seen ? rows.at(-1) : undefined);
  const page = {
    chat: chatView(keys, row, viewerOf(caller, access), { seats, roles, emails, pinned: pins.has(row.id), activity: activityOf(lastOf(rows), read, deps.now(), row), tags }),
    messages,
    people: guest ? withoutEmails(people) : people,
    ...pageTickets(keys, ctx, access, deps.now()),
    ...facts,
    replyModels,
    place,
  };
  return { page, window: { from: all[0]?.seq ?? 1, earlier: (from) => earlierViews(deps, keys, row, readerOf(caller), all, events, from) } };
}

export const readChat = async (deps: ChatsDeps, caller: Caller, rawId: string, seen = true, events = false): Promise<ChatPage> => (await readChatWindow(deps, caller, rawId, seen, events)).page;
