import { createHash } from 'node:crypto';
import { CHAT_FILES_MAX, CHAT_TEXT_MAX, chatFileOf, chatSentModelOf, chatTitleOf, type ChatFile, type SentModel } from '@metro-labs/core/chat';
import { mentionsIn, type ChatMention } from '@metro-labs/core/chat-mentions';
import { CHAT_TAG_MAX, chatTagsChangeOf, NO_CHAT_TAGS } from '@metro-labs/core/chat-tags';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { chatModels, chatSpend, type ChatModelRow } from '@metro-labs/connectors/db/model-calls';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatSigner } from '@metro-labs/http/chat-ticket';
import type { Session } from '@metro-labs/http/user-token';
import { projectTag, TagLimit, tagsOfChat, tagsOfChats } from '../db/chat-tags.js';
import type { Database } from '../db/client.js';
import {
  CHAT_MEMBERS_MAX,
  CHATS_PER_PERSON_MAX,
  chatAgentOf,
  chatsStartedBy,
  chatOf,
  insertChat,
  lastMessagesOf,
  markSeen,
  membersAmong,
  membersOf,
  messagesOf,
  peopleOf,
  pinsOf,
  placeOf,
  seenOf,
  visibleChats,
  type ChatPlace,
  type ChatRow,
  type LastMessage,
  type MessageRow,
  type Person,
} from '../db/chats.js';
import { mentionable } from './mentions.js';
import {
  canSee,
  chatKeysOf,
  chatView,
  isGroup,
  messageView,
  sealBody,
  sealTitle,
  senderOf,
  sendTicket,
  viewTicket,
  type ChatActivity,
  type ChatKeys,
  type ChatView,
  type MessageView,
} from './model.js';

export interface ChatsDeps {
  db: () => Database;
  seal: () => Buffer | null;
  signer: () => ChatSigner | null;
  now: () => number;
}

export interface Caller {
  session: Session;
  owner: string;
}

export interface OpenChat {
  row: ChatRow;
  members: string[];
  keys: ChatKeys;
}

export const keysOf = (deps: ChatsDeps): ChatKeys => chatKeysOf(deps.seal(), deps.signer());

const NOT_FOUND = (): ApiError => new ApiError('no such chat', 404);

export async function openChat(deps: ChatsDeps, caller: Caller, rawId: string): Promise<OpenChat> {
  const id = parseId(rawId);
  if (id === null) throw NOT_FOUND();
  const keys = keysOf(deps);
  const row = await chatOf(deps.db(), caller.owner, id);
  if (row === null) throw NOT_FOUND();
  const members = (await membersOf(deps.db(), [row.id])).get(row.id) ?? [];
  if (!canSee(row, caller.session.userId, members)) throw NOT_FOUND();
  return { row, members, keys };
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
    if (file === null) throw new ApiError('each file needs a name and a size of at most 20 MB', 400);
    return file;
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
  ...(mentions.length === 0 ? {} : { mentions }),
});

export async function validMembers(deps: ChatsDeps, owner: string, creator: string, value: unknown, kept: readonly string[] = []): Promise<string[]> {
  if (!Array.isArray(value) || value.length > CHAT_MEMBERS_MAX || !value.every((user): user is string => typeof user === 'string')) throw new ApiError(`members must be a list of at most ${String(CHAT_MEMBERS_MAX)} user ids`, 400);
  const wanted = [...new Set(value)].filter((user) => user !== creator);
  const known = await membersAmong(deps.db(), owner, wanted);
  if (wanted.some((user) => !known.has(user) && !kept.includes(user))) throw new ApiError('every member must belong to this organization', 400);
  return wanted.filter((user) => known.has(user));
}

export const isAdmin = (caller: Caller): boolean => caller.session.role === 'admin';

export async function callerSender(deps: ChatsDeps, caller: Caller): Promise<{ name: string; email: string | null }> {
  const [person] = await peopleOf(deps.db(), [caller.session.userId]);
  return senderOf(person);
}

const WORKING_MS = 130 * 60_000;

export function activityOf(last: LastMessage | undefined, seen: number, now: number, row: Pick<ChatRow, 'updatedAt' | 'workersUntil'>): ChatActivity {
  if (row.workersUntil !== null && row.workersUntil > now) return 'working';
  if (last === undefined) return null;
  if (last.waiting !== null && now - Math.max(last.waiting, row.updatedAt) < WORKING_MS) return 'working';
  return last.role === 'assistant' && last.seq > seen ? 'unread' : null;
}

function lastOf(rows: readonly MessageRow[]): LastMessage | undefined {
  const last = rows.findLast((m) => m.role !== 'event');
  if (last === undefined) return undefined;
  const asked = rows.findLast((m) => m.role === 'user');
  const answered = asked === undefined || asked.answeredBy !== null || rows.some((m) => m.replyTo === asked.id);
  return { role: last.role, seq: last.seq, at: last.at, waiting: answered ? null : asked.at };
}

const namedIn = (messages: readonly MessageView[]): string[] => messages.flatMap((m) => (m.event?.kind === 'members' ? [...m.event.added, ...m.event.removed] : []));

function withAnswers(rows: readonly MessageRow[]): MessageRow[] {
  const replies = new Map(rows.flatMap((m) => (m.role === 'assistant' && m.replyTo !== null ? [[m.replyTo, m.id] as const] : [])));
  return rows.map((m) => (m.role === 'user' && m.answeredBy === null ? { ...m, answeredBy: replies.get(m.id) ?? null } : m));
}

export async function activitiesOf(deps: ChatsDeps, user: string, rows: readonly ChatRow[]): Promise<Map<string, ChatActivity>> {
  const ids = rows.map((row) => row.id);
  const [last, seen] = await Promise.all([lastMessagesOf(deps.db(), ids), seenOf(deps.db(), user, ids)]);
  const now = deps.now();
  return new Map(rows.map((row) => [row.id, activityOf(last.get(row.id), seen.get(row.id) ?? 0, now, row)]));
}

export async function listChats(deps: ChatsDeps, caller: Caller): Promise<{ chats: ChatView[] }> {
  const keys = keysOf(deps);
  const rows = await visibleChats(deps.db(), caller.owner, caller.session.userId);
  const ids = rows.map((row) => row.id);
  const [members, pins, activities, tags] = await Promise.all([membersOf(deps.db(), ids), pinsOf(deps.db(), caller.session.userId, ids), activitiesOf(deps, caller.session.userId, rows), tagsOfChats(deps.db(), ids)]);
  return { chats: rows.map((row) => chatView(keys, row, caller.session, members.get(row.id) ?? [], pins.has(row.id), activities.get(row.id) ?? null, tags.get(row.id) ?? NO_CHAT_TAGS)) };
}

async function boxAgent(deps: ChatsDeps, owner: string, body: unknown): Promise<string> {
  const agent = parseId(isRecord(body) ? body.agent : undefined);
  const row = agent === null ? null : await chatAgentOf(deps.db(), owner, agent);
  if (row === null) throw new ApiError('no such agent', 404);
  if (row.kind !== 'box' || row.host === null) throw new ApiError('Only an agent with a server can chat for now.', 409);
  return row.id;
}

async function projectAtStart(deps: ChatsDeps, caller: Caller, body: unknown): Promise<string | null> {
  if (!isRecord(body) || body.project === undefined) return null;
  const change = chatTagsChangeOf({ project: body.project });
  if (change === null) throw new ApiError(`project is a name of at most ${String(CHAT_TAG_MAX)} characters or null`, 400);
  if (typeof change.project !== 'string') return null;
  try {
    return await projectTag(deps.db(), caller.owner, change.project, caller.session.userId, deps.now());
  } catch (err) {
    if (err instanceof TagLimit) throw new ApiError(`${err.message}. Use one of them.`, 409);
    throw err;
  }
}

export async function createChat(deps: ChatsDeps, caller: Caller, body: unknown): Promise<{ chat: ChatView; message: MessageView; ticket: string }> {
  const keys = keysOf(deps);
  const input = messageInputOf(body);
  const agent = await boxAgent(deps, caller.owner, body);
  if ((await chatsStartedBy(deps.db(), caller.owner, caller.session.userId)) >= CHATS_PER_PERSON_MAX) throw new ApiError(`You have ${String(CHATS_PER_PERSON_MAX)} chats in this organization. Delete some to start a new one.`, 409);
  const now = deps.now();
  const id = newId();
  const messageId = newId();
  const row: ChatRow = { id, owner: caller.owner, agent, createdBy: caller.session.userId, title: sealTitle(keys, caller.owner, id, chatTitleOf(input.text === '' ? (input.files[0]?.name ?? '') : input.text)), shared: 'private', createdAt: now, updatedAt: now, workersUntil: null };
  const members = await validMembers(deps, caller.owner, caller.session.userId, isRecord(body) && body.members !== undefined ? body.members : []);
  const mentions = mentionsIn(input.text, await mentionable(deps.db(), row, members, caller.session.userId));
  const first = { id: messageId, chat: id, seq: 1, role: 'user' as const, author: caller.session.userId, replyTo: null, answeredBy: null, body: sealBody(keys, caller.owner, id, messageId, bodyOf(input, mentions)), at: now };
  const sender = await callerSender(deps, caller);
  const project = await projectAtStart(deps, caller, body);
  await insertChat(deps.db(), row, first, members, project);
  const tags = project === null ? NO_CHAT_TAGS : await tagsOfChat(deps.db(), id);
  const ctx = { chat: row, session: caller.session, ...sender, admin: isAdmin(caller), group: members.length > 0 };
  return { chat: chatView(keys, row, caller.session, members, false, 'working', tags), message: messageView(keys, caller.owner, first), ticket: sendTicket(keys, ctx, messageId, input, now) };
}

export interface ChatSpend {
  micros: number;
  workers: { id: string; parent: string | null; micros: number }[];
}

export interface ChatPage {
  chat: ChatView;
  messages: MessageView[];
  people: Person[];
  ticket: string;
  spend: ChatSpend | null;
  models: ChatModelRow[];
  place: ChatPlace | null;
}

async function modelsOf(deps: ChatsDeps, row: ChatRow): Promise<ChatModelRow[]> {
  try {
    return await chatModels(deps.db(), row.owner, row.agent, row.id);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: the models a chat used could not be read, so the chat shows without them');
    return [];
  }
}

async function spendOf(deps: ChatsDeps, row: ChatRow): Promise<ChatSpend | null> {
  try {
    const rows = await chatSpend(deps.db(), row.owner, row.agent, row.id);
    if (rows.length === 0) return null;
    const workers = rows.flatMap((one) => (one.worker === null ? [] : [{ id: one.worker, parent: one.parent, micros: one.micros }]));
    return { micros: rows.reduce((sum, one) => sum + one.micros, 0), workers };
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chats: what a chat spent could not be read, so the chat shows without it');
    return null;
  }
}

async function readUpTo(deps: ChatsDeps, caller: Caller, chat: string, newest: MessageRow | undefined): Promise<number> {
  if (newest === undefined) return (await seenOf(deps.db(), caller.session.userId, [chat])).get(chat) ?? 0;
  await markSeen(deps.db(), chat, caller.session.userId, newest.seq);
  return newest.seq;
}

export async function readChat(deps: ChatsDeps, caller: Caller, rawId: string, seen = true, events = false): Promise<ChatPage> {
  const { row, members, keys } = await openChat(deps, caller, rawId);
  const [all, pins, spend, models, place, tags] = await Promise.all([messagesOf(deps.db(), row.id), pinsOf(deps.db(), caller.session.userId, [row.id]), spendOf(deps, row), modelsOf(deps, row), placeOf(deps.db(), row.id, caller.session.userId), tagsOfChat(deps.db(), row.id)]);
  const rows = events ? all : all.filter((m) => m.role !== 'event');
  const authors = rows.flatMap((m) => (m.author === null ? [] : [m.author]));
  const messages = withAnswers(rows).map((m) => messageView(keys, row.owner, m));
  const people = await peopleOf(deps.db(), [row.createdBy, ...members, ...authors, ...namedIn(messages), caller.session.userId]);
  const me = people.find((person) => person.id === caller.session.userId);
  const ctx = { chat: row, session: caller.session, ...senderOf(me), admin: isAdmin(caller), group: isGroup(row, members) };
  const read = await readUpTo(deps, caller, row.id, seen ? rows.at(-1) : undefined);
  return {
    chat: chatView(keys, row, caller.session, members, pins.has(row.id), activityOf(lastOf(rows), read, deps.now(), row), tags),
    messages,
    people,
    ticket: viewTicket(keys, ctx, deps.now()),
    spend,
    models,
    place,
  };
}

export interface SameChat {
  same: true;
  rev: string;
  ticket: string;
  place: ChatPlace | null;
}

export type ChatRead = (ChatPage & { rev: string }) | SameChat;

const KNOWN = /[?&]known=([A-Za-z0-9_-]{43})(?:&|$)/;

export const knownRev = (url: string): string | null => KNOWN.exec(url)?.[1] ?? null;

const revOf = (page: ChatPage): string => createHash('sha256').update(JSON.stringify([page.chat, page.messages, page.people, page.spend, page.models])).digest('base64url');

export function sinceKnown(page: ChatPage, known: string | null): ChatRead {
  const rev = revOf(page);
  return rev === known ? { same: true, rev, ticket: page.ticket, place: page.place } : { ...page, rev };
}
