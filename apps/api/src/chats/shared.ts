import type { IncomingMessage, ServerResponse } from 'node:http';
import { partWithoutPreview } from '@metro-labs/core/chat';
import { withoutPreview } from '@metro-labs/core/chat-image';
import { NO_CHAT_TAGS } from '@metro-labs/core/chat-tags';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { bearerSession, bearerToken, type KeySource, type Session } from '@metro-labs/http/user-token';
import { guestChats, reachIn, seatsOf, type ChatAccess, type Reach } from '../db/chat-seats.js';
import { chatAgentOf, chatById, messagesOf, type ChatRow } from '../db/chats.js';
import { organizationNameOf } from '../db/directory-rows.js';
import { ID } from '../server-route.js';
import { withTitles } from './links.js';
import { chatView, guestAccess, memberAccess, openTitle, type MessageView, type Viewer } from './model.js';
import { activityOf, ALL_SEEN, chatMessages, chatPeople, keysOf, lastOf, readChat, withoutEmails, type Caller, type ChatPage, type ChatsDeps } from './read.js';
import { reportReply } from './report.js';
import { knownRev, sinceKnown } from './since.js';
import { postMessage, retryTicket, watchTicket } from './send.js';
import { removeMessage } from './withdraw.js';

const LIST = /^\/api\/shared\/chats\/?$/;
const ONE = new RegExp(`^/api/shared/chats/${ID}$`);
const WRITE = new RegExp(`^/api/shared/chats/${ID}/(?:(messages)|(ticket)|messages/${ID}/ticket|messages/${ID}/(report))$`);
const MESSAGE = new RegExp(`^/api/shared/chats/${ID}/messages/${ID}$`);
const BODY_MAX = 128 * 1024;
const PUBLIC_KEPT_MS = 3_000;
const PUBLIC_KEPT_MAX = 500;
export const OPEN_READS_PER_SECOND = 100;

export interface SharedChatsDeps extends ChatsDeps {
  keys: KeySource;
}

interface SharedAgent {
  id: string;
  name: string | null;
  avatar: string | null;
  host?: string;
}

interface Shared {
  viewer: 'guest' | 'public';
  organization: string | null;
  agent: SharedAgent;
}

type SharedPage = ChatPage & Shared;

const NOT_FOUND = (): ApiError => new ApiError('no such chat', 404);

const NOBODY: Session = { userId: '', sessionId: '', organization: null, role: null, expiresAt: 0 };
const PUBLIC_VIEWER: Viewer = { session: NOBODY, access: 'read', guest: true };

const guestCaller = (session: Session, owner: string): Caller => ({ session: { ...session, organization: null, role: null }, owner, guest: true });

async function signedIn(req: IncomingMessage, keys: KeySource): Promise<Session | null> {
  const session = await bearerSession(req, keys);
  if (session === null && bearerToken(req) !== null) throw new ApiError('unauthorized', 401);
  return session;
}

async function needSession(req: IncomingMessage, keys: KeySource): Promise<Session> {
  const session = await bearerSession(req, keys);
  if (session === null) throw new ApiError('unauthorized', 401);
  return session;
}

async function facts(deps: ChatsDeps, row: ChatRow, viewer: Shared['viewer'], reaches = false): Promise<Shared> {
  const [organization, agent] = await Promise.all([organizationNameOf(deps.db(), row.owner), chatAgentOf(deps.db(), row.owner, row.agent)]);
  const host = reaches && agent?.kind === 'box' && agent.host !== null ? { host: agent.host } : {};
  return { viewer, organization, agent: { id: row.agent, name: agent?.name ?? null, avatar: agent?.avatar ?? null, ...host } };
}

const outsideMessage = (message: MessageView): MessageView => ({
  ...message,
  model: null,
  files: message.files.map(withoutPreview),
  reply: message.reply === null ? null : { ...message.reply, parts: message.reply.parts.map(partWithoutPreview) },
});

const outside = (page: ChatPage, shared: Shared): SharedPage => ({ ...page, messages: page.messages.map(outsideMessage), ...shared });

async function publicPage(deps: ChatsDeps, row: ChatRow): Promise<SharedPage> {
  const keys = keysOf(deps);
  const { rows, messages: stored } = chatMessages(keys, row, await messagesOf(deps.db(), row.id), false);
  const messages = await withTitles(deps.db(), keys, { owner: row.owner, user: null }, stored);
  const people = withoutEmails(await chatPeople(deps, row, [], messages));
  const activity = activityOf(lastOf(rows), ALL_SEEN, deps.now(), row);
  const chat = chatView(keys, row, PUBLIC_VIEWER, { seats: [], roles: [], emails: new Map(), pinned: false, activity, tags: NO_CHAT_TAGS });
  return outside({ chat, messages, people, ticket: '', spend: null, models: [], replyModels: [], place: null }, await facts(deps, row, 'public'));
}

const kept = new Map<string, { at: number; page: SharedPage }>();

async function keptPublicPage(deps: ChatsDeps, row: ChatRow): Promise<SharedPage> {
  const now = deps.now();
  const held = kept.get(row.id);
  if (held !== undefined && now - held.at < PUBLIC_KEPT_MS) return held.page;
  const page = await publicPage(deps, row);
  for (const [id, one] of kept) if (now - one.at >= PUBLIC_KEPT_MS) kept.delete(id);
  if (kept.size < PUBLIC_KEPT_MAX) kept.set(row.id, { at: now, page });
  return page;
}

async function guestPage(deps: ChatsDeps, session: Session, row: ChatRow): Promise<SharedPage> {
  const page = await readChat(deps, guestCaller(session, row.owner), row.id, false, false);
  return outside(page, await facts(deps, row, 'guest', page.ticket !== '' || page.watch !== undefined));
}

async function outsideChat(deps: ChatsDeps, id: string | null): Promise<ChatRow> {
  const row = id === null ? null : await chatById(deps.db(), id);
  if (row === null || row.agents.length > 1) throw NOT_FOUND();
  return row;
}

async function guestWrite(deps: SharedChatsDeps, req: IncomingMessage, [rawId = '', messages, ticket, message = '', reported = '', report]: string[]): Promise<unknown> {
  const session = await needSession(req, deps.keys);
  const id = parseId(rawId);
  const row = await outsideChat(deps, id);
  const caller = guestCaller(session, row.owner);
  if (messages !== undefined) return postMessage(deps, caller, row.id, await readJsonBody(req, BODY_MAX));
  if (report !== undefined) return reportReply(deps, caller, row.id, reported, await readJsonBody(req, BODY_MAX));
  return ticket === undefined ? retryTicket(deps, caller, row.id, message) : watchTicket(deps, caller, row.id);
}

async function guestRemove(deps: SharedChatsDeps, req: IncomingMessage, [rawId = '', message = '']: string[]): Promise<unknown> {
  const session = await needSession(req, deps.keys);
  const row = await outsideChat(deps, parseId(rawId));
  return removeMessage(deps, guestCaller(session, row.owner), row.id, message);
}

let openReads = { second: 0, count: 0 };

function spendOpenRead(now: number): void {
  const second = Math.floor(now / 1000);
  if (openReads.second !== second) openReads = { second, count: 0 };
  openReads.count += 1;
  if (openReads.count > OPEN_READS_PER_SECOND) throw new ApiError('Too many people are opening shared chats right now. Try again in a moment.', 429);
}

const isMember = (session: Session, row: ChatRow, reach: Reach): boolean => session.organization === row.owner && memberAccess(row, session.userId, reach) !== null;

async function sharedChat(deps: SharedChatsDeps, req: IncomingMessage, rawId: string): Promise<unknown> {
  const known = knownRev(req.url ?? '');
  const id = parseId(rawId);
  const session = await signedIn(req, deps.keys);
  if (session === null) spendOpenRead(deps.now());
  const row = await outsideChat(deps, id);
  if (session !== null) {
    const reach = await reachIn(deps.db(), row, session.userId);
    if (guestAccess(session.userId, reach.seats) !== null) return sinceKnown(await guestPage(deps, session, row), known);
    if (isMember(session, row, reach)) return { member: true };
  }
  if (!row.public) throw NOT_FOUND();
  return sinceKnown(await keptPublicPage(deps, row), known);
}

interface SharedRow {
  id: string;
  title: string;
  access: ChatAccess;
  organization: string | null;
  agent: SharedAgent;
  updatedAt: number;
}

async function sharedChats(deps: SharedChatsDeps, req: IncomingMessage): Promise<{ chats: SharedRow[] }> {
  const session = await needSession(req, deps.keys);
  const keys = keysOf(deps);
  const rows = await guestChats(deps.db(), session.userId);
  const seats = await seatsOf(deps.db(), rows.map((row) => row.id));
  const chats: SharedRow[] = [];
  for (const row of rows) {
    const access = guestAccess(session.userId, seats.get(row.id) ?? []);
    if (access === null) continue;
    const { organization, agent } = await facts(deps, row, 'guest');
    chats.push({ id: row.id, title: openTitle(keys, row), access, organization, agent, updatedAt: row.updatedAt });
  }
  return { chats };
}

type Handler = (deps: SharedChatsDeps, req: IncomingMessage) => Promise<unknown>;

const ONE_CHAT: readonly [RegExp, string, (deps: SharedChatsDeps, req: IncomingMessage, found: string[]) => Promise<unknown>][] = [
  [ONE, 'GET', (deps, req, [id = '']) => sharedChat(deps, req, id)],
  [WRITE, 'POST', guestWrite],
  [MESSAGE, 'DELETE', guestRemove],
];

function handlerOf(path: string, method: string): Handler | null | undefined {
  if (LIST.test(path)) return method === 'GET' ? sharedChats : null;
  for (const [pattern, verb, run] of ONE_CHAT) {
    const found = pattern.exec(path)?.slice(1);
    if (found !== undefined) return method === verb ? (deps, req) => run(deps, req, found) : null;
  }
  return undefined;
}

export function handleSharedChatsRequest(req: IncomingMessage, res: ServerResponse, deps: SharedChatsDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const handler = handlerOf(path, req.method ?? '');
  if (handler === undefined) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (handler === null) {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  handler(deps, req)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'shared chats');
    });
  return true;
}
