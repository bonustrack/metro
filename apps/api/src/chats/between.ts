import { CHAT_TEXT_MAX, chatModelOf, type ChatModel, type ChatSender, type SentModel } from '@metro-labs/core/chat';
import { chatLink } from '@metro-labs/core/chat-links';
import { SESSION_HOPS_MAX, SESSION_READ_DEFAULT, SESSION_READ_MAX, SESSION_SENDS_PER_HOUR } from '@metro-labs/core/chat-sessions';
import { newId, parseId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { membershipOf } from '@metro-labs/connectors/db/member-tokens';
import { ApiError } from '@metro-labs/http/api-error';
import { agentNames } from '../db/chat-agents.js';
import { appendBetween, lastAskedIn, siblingChats, wroteIn } from '../db/chat-between.js';
import { reachIn, roleSeatsOf, rolesHeld, seatsOf, type ChatAccess } from '../db/chat-seats.js';
import { tagsOfChat, tagsOfChats } from '../db/chat-tags.js';
import { peopleOf } from '../db/chat-people.js';
import { chatsOpenTo, messageOf, messagesOf, type ChatRow } from '../db/chats.js';
import type { Database } from '../db/client.js';
import { agentChat, type AgentChatsDeps } from './agent-chat.js';
import { entryOf, markIn, writersOf } from './agent-history.js';
import { withTitles } from './links.js';
import { memberAccess, messageView, openTitle, sealBody, senderOf, type ChatKeys } from './model.js';
import { activitiesOf, bodyOf, keysOf } from './read.js';
import { noteEvent } from './write.js';

const HOUR_MS = 60 * 60_000;
const READ_CHARS_MAX = 30_000;
const NO_PROJECT = 'This chat has no project, so it can reach no other chat. A person sets its project on metro.box.';
const NOT_REACHED = 'No such chat here. A chat reaches only chats of the same agent and the same project, which the person it works for can open. session_list lists them.';
const READ_ONLY = 'The person this work is for can read that chat, not write in it, so nothing was sent.';
const TOO_MANY = `This chat already sent ${String(SESSION_SENDS_PER_HOUR)} messages to other chats in the last hour, so this one was not sent.`;
const TOO_FAR = `This work already went through ${String(SESSION_HOPS_MAX)} messages between chats without a person writing, so this one was not sent. Say here where the work stands and let a person go on.`;
const FULL = 'Too many messages already wait for an answer in that chat, so this one was not sent. Try again later.';
const NOT_A_MEMBER = 'Metro cannot tell which member of the organization this work is for, so it reaches no other chat.';

interface Asking {
  db: Database;
  keys: ChatKeys;
  chat: ChatRow;
  agent: string;
  by: string;
  admin: boolean;
  input: Record<string, unknown>;
}

const linkOf = (keys: ChatKeys, row: ChatRow): string => chatLink(`#/${row.owner}/chat/${row.id}`, openTitle(keys, row));

async function askingOf(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown, ownToo = false): Promise<Asking> {
  const db = deps.db();
  const { chat, input } = await agentChat(db, identity, body);
  const by = typeof input.by === 'string' ? input.by : '';
  const member = by !== '' && (await wroteIn(db, chat.id, by)) ? await membershipOf(db, chat.owner, by) : null;
  if (member === null) throw new ApiError(NOT_A_MEMBER, 403);
  const own = ownToo && chat.agents.length > 1 && input.target === chat.id;
  if (!own && (await tagsOfChat(db, chat.id)).project === null) throw new ApiError(NO_PROJECT, 409);
  return { db, keys: keysOf(deps), chat, agent: identity.agent, by, admin: member.admin, input };
}

async function targetOf({ db, chat, agent, by, input }: Asking): Promise<{ row: ChatRow; access: ChatAccess }> {
  const id = parseId(input.target);
  const [row] = id === null ? [] : id === chat.id && chat.agents.length > 1 ? await chatsOpenTo(db, chat.owner, by, [id]) : await siblingChats(db, chat, agent, by, id);
  const access = row === undefined ? null : memberAccess(row, by, await reachIn(db, row, by));
  if (row === undefined || access === null) throw new ApiError(NOT_REACHED, 404);
  return { row, access };
}

async function list(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const { db, keys, chat, agent, by } = await askingOf(deps, identity, body);
  const rows = await siblingChats(db, chat, agent, by);
  const ids = rows.map((row) => row.id);
  const [own, tags, seats, roles, held, activity] = await Promise.all([tagsOfChat(db, chat.id), tagsOfChats(db, ids), seatsOf(db, ids), roleSeatsOf(db, ids), rolesHeld(db, chat.owner, by), activitiesOf(deps, by, rows)]);
  const chats = rows.map((row) => ({
    id: row.id,
    title: openTitle(keys, row),
    link: linkOf(keys, row),
    status: tags.get(row.id)?.status ?? null,
    updatedAt: row.updatedAt,
    working: activity.get(row.id) === 'working',
    write: memberAccess(row, by, { agent: true, seats: seats.get(row.id) ?? [], roles: roles.get(row.id) ?? [], held }) === 'write',
  }));
  return { project: own.project, chats };
}

const skipOf = (raw: unknown): number => (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : 0);

const countOf = (raw: unknown): number => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? Math.min(raw, SESSION_READ_MAX) : SESSION_READ_DEFAULT);

async function read(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const asking = await askingOf(deps, identity, body, true);
  const { db, keys, agent, by, input } = asking;
  const { row } = await targetOf(asking);
  const views = await withTitles(db, keys, { owner: row.owner, user: by }, (await messagesOf(db, row.id)).map((message) => messageView(keys, row.owner, message)));
  const people = new Map((await peopleOf(db, views.flatMap((view) => (view.author === null ? [] : [view.author])))).map((person) => [person.id, person]));
  const reader = { agent, names: await agentNames(db, row.owner, writersOf(views)), ...(row.id === asking.chat.id ? markIn(row) : {}) };
  const all = views.flatMap((view) => {
    const entry = entryOf(view, people, reader);
    return entry === null || entry.text === '' ? [] : [{ who: entry.name, text: entry.text, at: view.at }];
  });
  const said = all.slice(0, Math.max(0, all.length - skipOf(input.skip)));
  const messages: typeof said = [];
  let used = 0;
  for (const one of said.slice(-countOf(input.count)).reverse()) {
    used += one.text.length;
    if (used > READ_CHARS_MAX && messages.length > 0) break;
    messages.unshift(one);
  }
  return { title: openTitle(keys, row), link: linkOf(keys, row), messages, older: said.length - messages.length };
}

function textOf(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '' || text.length > CHAT_TEXT_MAX) throw new ApiError(`text must be 1 to ${String(CHAT_TEXT_MAX)} characters`, 400);
  return text;
}

async function modelIn({ db, keys }: Asking, row: ChatRow, last: string | null): Promise<SentModel | null> {
  const message = last === null ? null : await messageOf(db, row.id, last);
  return message === null ? null : (messageView(keys, row.owner, message).model ?? null);
}

const pickOf = (model: SentModel | null): ChatModel | null => (model === null ? null : chatModelOf({ connection: model.connection, model: model.id }));

async function hopsFrom({ db, chat }: Asking): Promise<number> {
  const hops = ((await lastAskedIn(db, chat.id))?.hops ?? 0) + 1;
  if (hops > SESSION_HOPS_MAX) throw new ApiError(TOO_FAR, 409);
  return hops;
}

async function writableTarget(asking: Asking): Promise<ChatRow> {
  const { row, access } = await targetOf(asking);
  if (access !== 'write') throw new ApiError(READ_ONLY, 403);
  return row;
}

interface SessionSent {
  message: string;
  target: string;
  title: string;
  link: string;
  from: { chat: string; title: string };
  sender: ChatSender;
  model: ChatModel | null;
}

async function send(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown> & SessionSent> {
  const asking = await askingOf(deps, identity, body);
  const { db, keys, chat, by, admin, input } = asking;
  const text = textOf(input.text);
  const row = await writableTarget(asking);
  const hops = await hopsFrom(asking);
  const now = deps.now();
  const id = newId();
  const model = await modelIn(asking, row, (await lastAskedIn(db, row.id))?.id ?? null);
  const sealed = sealBody(keys, row.owner, row.id, id, { ...bodyOf({ text, files: [], model }), via: linkOf(keys, chat) });
  const kept = await appendBetween(db, chat.id, { id, chat: row.id, role: 'user', author: by, replyTo: null, answeredBy: null, body: sealed, at: now, hops, asked: { [asking.agent]: null } }, { since: now - HOUR_MS, max: SESSION_SENDS_PER_HOUR });
  if (kept !== 'sent') throw new ApiError(kept === 'limit' ? TOO_MANY : FULL, 409);
  await noteEvent(db, keys, chat, { kind: 'wrote', to: linkOf(keys, row) }, by, now);
  deps.live?.chat(chat.owner, chat.id);
  deps.live?.chat(row.owner, row.id);
  deps.agents?.wake();
  const [person] = await peopleOf(db, [by]);
  log.info({ chat: chat.id, to: row.id, agent: identity.agent, hops }, 'chats: an agent wrote from one chat to another');
  return { message: id, target: row.id, title: openTitle(keys, row), link: linkOf(keys, row), from: { chat: chat.id, title: openTitle(keys, chat) }, sender: { ...senderOf(person), ...(admin ? { admin } : {}) }, model: pickOf(model) };
}

export const BETWEEN = {
  '/api/agents/chats/sessions/list': list,
  '/api/agents/chats/sessions/read': read,
  '/api/agents/chats/sessions/send': send,
};
