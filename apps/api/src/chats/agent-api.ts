import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_QUEUE_MAX, chatReplyOf, type ChatReply } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { sendJson } from '@metro-labs/http/api-http';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { agentFailure, signedRequest } from '../agent-request.js';
import { agentChat, chatServedBy, type AgentChatsDeps } from './agent-chat.js';
import { FILE_PATH, lendFile } from './agent-files.js';
import { browserAccess } from './browser.js';
import { agentNotes, NOTES_PATH } from './notes.js';
import { RUN_PATH, saveRun } from './agent-runs.js';
import { BETWEEN } from './between.js';
import { saveWorker, WORKER_PATH } from './workers.js';
import type { Database } from '../db/client.js';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import { agentRenamesSince, appendMessage, appendPost, ChatStopped, messageOf, replaceReply, replyOf, setWorkersUntil, updateChat, userMessagesAmong, type ChatRow, type Follows, type MessageRow, type NewMessage } from '../db/chats.js';
import { openTitle, sealBody, sealTitle } from './model.js';
import { chatSessionsOf, setChatSession } from '../db/agent-sessions.js';
import { leftOf, sessionsAfter, sessionsOfChat } from './runtime-sessions.js';
import { setRunState } from '../db/routines.js';
import { chatSessionIdOf } from '@metro-labs/core/session-paths';
import { chatHistory, said } from './agent-history.js';
import { chatTitleOf, noteRename } from './write.js';
import { keysOf } from './read.js';
import { saveChatTags, tagsChangeOf } from './tags.js';
import { tagOptions, tagsOfChat } from '../db/chat-tags.js';

const PATH = '/api/agents/chats/reply';
const POST_PATH = '/api/agents/chats/post';
const TITLE_PATH = '/api/agents/chats/title';
const WORKERS_PATH = '/api/agents/chats/workers';
const TAGS_PATH = '/api/agents/chats/tags';
const NO_AGENT_PROJECT = 'An agent cannot change the project of a chat. A person sets it on metro.box.';
const SESSION_PATH = '/api/agents/chats/session';
const SESSION_READ_PATH = '/api/agents/chats/session/read';
const HISTORY_PATH = '/api/agents/chats/history';
export const WORKERS_HOLD_MS = 15 * 60_000;
export const RENAMES_PER_HOUR = 10;
export const TAG_CHANGES_PER_HOUR = 30;
const BODY_MAX = 640 * 1024;
const HOUR_MS = 60 * 60_000;
const POST_WINDOW_MS = 7 * 24 * HOUR_MS;
export const POSTS_PER_HOUR = 120;
const TAKEN = 'that message id is already taken';
const TOO_OLD = 'this chat has no recent message the agent could follow up';
const TOO_MANY = `the agent already posted ${String(POSTS_PER_HOUR)} messages in this chat in the last hour`;
const TOO_MANY_TAG_CHANGES = `the agent already changed this chat ${String(TAG_CHANGES_PER_HOUR)} times in the last hour`;
const TOO_MANY_RENAMES = `the agent already renamed this chat ${String(RENAMES_PER_HOUR)} times in the last hour`;

export type { AgentChatsDeps } from './agent-chat.js';

const NOT_FOUND = 'no such chat message for this agent';
export const STOPPED = 'this chat was stopped, so nothing from before is posted';
const ANSWERS_MAX = 2 * CHAT_QUEUE_MAX;

function answersOf(value: unknown, message: string): string[] {
  if (value === undefined) return [message];
  const ids = Array.isArray(value) && value.length <= ANSWERS_MAX ? value.map(parseId) : null;
  if (ids === null || ids.some((id) => id === null)) throw new ApiError(`answers must be a list of at most ${String(ANSWERS_MAX)} message ids`, 400);
  return [...new Set([...ids.filter((id): id is string => id !== null), message])];
}

function replyInput(body: unknown): { reply: ChatReply; chatId: string; messageId: string; answers: string[] } {
  const input = isRecord(body) ? body : {};
  const reply = chatReplyOf(input.reply);
  const chatId = parseId(input.chat);
  const messageId = parseId(input.message);
  if (reply === null || chatId === null || messageId === null) throw new ApiError('chat, message and reply are required', 400);
  return { reply, chatId, messageId, answers: answersOf(input.answers, messageId) };
}

async function askedOf(db: Database, identity: AgentKeyRow, chatId: string, messageId: string, answers: readonly string[]): Promise<{ chat: ChatRow; asked: MessageRow }> {
  const chat = await chatServedBy(db, identity, chatId);
  const asked = chat === null ? null : await messageOf(db, chat.id, messageId);
  if (chat === null || asked?.role !== 'user') throw new ApiError(NOT_FOUND, 404);
  if ((await userMessagesAmong(db, chat.id, answers, identity.agent)).size !== answers.length) throw new ApiError(NOT_FOUND, 404);
  return { chat, asked };
}

export const hasWords = (reply: ChatReply): boolean => reply.state !== 'stopped' && said(reply.parts) !== '';

const followsOf = (reply: ChatReply, cause: MessageRow): Follows => ({ ...(reply.state === 'stopped' ? {} : { after: cause.seq }), wakes: hasWords(reply) });

export function refusal(err: unknown): never {
  if (err instanceof ChatStopped) throw new ApiError(STOPPED, 409);
  throw err;
}

async function saveReply(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ id: string }> {
  const { reply, chatId, messageId, answers } = replyInput(body);
  const keys = keysOf(deps);
  const db = deps.db();
  const { chat, asked } = await askedOf(db, identity, chatId, messageId, answers);
  const now = deps.now();
  const kept = await replyOf(db, chat.id, asked.id, identity.agent);
  const id = kept?.id ?? newId();
  const sealed = sealBody(keys, chat.owner, chat.id, id, reply);
  const row: NewMessage = { id, chat: chat.id, role: 'assistant', author: null, replyTo: asked.id, answeredBy: null, body: sealed, at: now, agent: identity.agent, forUser: asked.author };
  if (kept === null) await appendMessage(db, row, answers, followsOf(reply, asked)).catch(refusal);
  else await replaceReply(db, chat.id, id, sealed, answers, identity.agent);
  if (asked.seq === 1) await setRunState(db, chat.id, reply.state);
  deps.live?.chat(chat.owner, chat.id);
  if (asked.seq === 1) deps.live?.routines(chat.owner);
  deps.agents?.wake();
  log.info({ chat: chat.id, agent: identity.agent, state: reply.state, parts: reply.parts.length, answers: answers.length }, 'chats: an agent reply was kept');
  return { id };
}

function postInput(body: unknown): { reply: ChatReply; chatId: string; id: string; after: string } {
  const input = isRecord(body) ? body : {};
  const reply = chatReplyOf(input.reply);
  const chatId = parseId(input.chat);
  const id = parseId(input.id);
  const after = parseId(input.after);
  if (reply === null || chatId === null || id === null || after === null) throw new ApiError('chat, id, after and reply are required', 400);
  return { reply, chatId, id, after };
}

async function servedChat(db: Database, identity: AgentKeyRow, chatId: string, after: string, now: number): Promise<{ chat: ChatRow; cause: MessageRow }> {
  const chat = await chatServedBy(db, identity, chatId);
  const cause = chat === null ? null : await messageOf(db, chat.id, after);
  if (chat === null || (cause?.role !== 'user' && cause?.role !== 'assistant')) throw new ApiError(NOT_FOUND, 404);
  if (now - cause.at > POST_WINDOW_MS) throw new ApiError(TOO_OLD, 409);
  return { chat, cause };
}

class PostLimit extends ApiError {
  constructor(
    message = TOO_MANY,
    readonly code = 'post_limit',
  ) {
    super(message, 429);
  }
}

async function keepPost(db: Database, row: NewMessage, follows: Follows, now: number): Promise<void> {
  let kept: boolean;
  try {
    kept = await appendPost(db, row, now - HOUR_MS, POSTS_PER_HOUR, follows);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ApiError(TAKEN, 409);
    return refusal(err);
  }
  if (!kept) throw new PostLimit();
}

async function savePost(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ id: string }> {
  const { reply, chatId, id, after } = postInput(body);
  const db = deps.db();
  const now = deps.now();
  const { chat, cause } = await servedChat(db, identity, chatId, after, now);
  const kept = await messageOf(db, chat.id, id);
  if (kept !== null && (kept.role !== 'assistant' || kept.replyTo !== null || (kept.agent ?? identity.agent) !== identity.agent)) throw new ApiError(TAKEN, 409);
  const sealed = sealBody(keysOf(deps), chat.owner, chat.id, id, reply);
  const row: NewMessage = { id, chat: chat.id, role: 'assistant', author: null, replyTo: null, answeredBy: null, body: sealed, at: now, agent: identity.agent, forUser: cause.role === 'user' ? cause.author : cause.forUser };
  if (kept === null) await keepPost(db, row, followsOf(reply, cause), now);
  else await replaceReply(db, chat.id, id, sealed);
  deps.agents?.wake();
  deps.live?.chat(chat.owner, chat.id);
  log.info({ chat: chat.id, agent: identity.agent, state: reply.state, parts: reply.parts.length }, 'chats: an agent post was kept');
  return { id };
}

async function saveTitle(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ renamed: boolean }> {
  const input = isRecord(body) ? body : {};
  const chatId = parseId(input.chat);
  if (chatId === null) throw new ApiError('chat and title are required', 400);
  const title = chatTitleOf(input.title);
  const db = deps.db();
  const keys = keysOf(deps);
  const chat = await chatServedBy(db, identity, chatId);
  if (chat === null) throw new ApiError('no such chat for this agent', 404);
  if (openTitle(keys, chat) === title) return { renamed: false };
  const now = deps.now();
  if ((await agentRenamesSince(db, chat.id, now - HOUR_MS)) >= RENAMES_PER_HOUR) throw new PostLimit(TOO_MANY_RENAMES, 'rename_limit');
  await updateChat(db, chat.id, { title: sealTitle(keys, chat.owner, chat.id, title) });
  await noteRename(db, keys, chat, title, null, now, identity.agent);
  deps.live?.chat(chat.owner, chat.id);
  log.info({ chat: chat.id, agent: identity.agent }, 'chats: an agent renamed a chat');
  return { renamed: true };
}

async function saveWorkers(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ running: boolean }> {
  const input = isRecord(body) ? body : {};
  const chatId = parseId(input.chat);
  if (chatId === null || typeof input.running !== 'boolean') throw new ApiError('chat and running are required', 400);
  const db = deps.db();
  const found = await chatServedBy(db, identity, chatId);
  if (found === null) throw new ApiError('no such chat for this agent', 404);
  await setWorkersUntil(db, found.id, identity.agent, input.running ? deps.now() + WORKERS_HOLD_MS : null);
  deps.live?.chat(found.owner, found.id);
  return { running: input.running };
}

async function saveTags(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const db = deps.db();
  const { chat } = await agentChat(db, identity, body);
  const change = tagsChangeOf(body);
  if (change.project !== undefined) throw new ApiError(NO_AGENT_PROJECT, 403);
  const now = deps.now();
  if (Object.keys(change).length === 0) return { tags: await tagsOfChat(db, chat.id), options: await tagOptions(db, chat.owner), changed: false };
  if ((await agentRenamesSince(db, chat.id, now - HOUR_MS)) >= TAG_CHANGES_PER_HOUR) throw new PostLimit(TOO_MANY_TAG_CHANGES, 'tag_limit');
  const answer = await saveChatTags(db, keysOf(deps), chat, change, null, now, identity.agent);
  if (answer.changed) {
    deps.live?.chat(chat.owner, chat.id);
    log.info({ chat: chat.id, agent: identity.agent }, 'chats: an agent changed the status, priority or labels of a chat');
  }
  return { ...answer };
}

async function saveSession(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ session: string | null }> {
  const db = deps.db();
  const { chat, input } = await agentChat(db, identity, body);
  const session = input.session === null ? null : chatSessionIdOf(input.session);
  if (input.session !== null && session === null) throw new ApiError('session must be a session id or null', 400);
  const left = leftOf(input.left);
  if (left !== null && (await messageOf(db, chat.id, left.before)) === null) throw new ApiError(NOT_FOUND, 404);
  await setChatSession(db, chat.id, identity.agent, session, (stored) => sessionsAfter(stored, session, left));
  return { session };
}

async function readSession(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const db = deps.db();
  const { chat } = await agentChat(db, identity, body);
  const stored = await chatSessionsOf(db, chat.id, identity.agent);
  return { session: stored.session, sessions: await sessionsOfChat(db, chat, identity.agent, stored) };
}

async function readHistory(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const { chat, input } = await agentChat(deps.db(), identity, body);
  return chatHistory(deps, chat, identity.agent, input);
}

const SAVES: Record<string, (deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown) => Promise<Record<string, unknown>>> = {
  [PATH]: saveReply,
  [POST_PATH]: savePost,
  [TITLE_PATH]: saveTitle,
  [WORKERS_PATH]: saveWorkers,
  [TAGS_PATH]: saveTags,
  [SESSION_PATH]: saveSession,
  [SESSION_READ_PATH]: readSession,
  [HISTORY_PATH]: readHistory,
  [WORKER_PATH]: saveWorker,
  [RUN_PATH]: saveRun,
  [FILE_PATH]: lendFile,
  [NOTES_PATH]: agentNotes,
  '/api/agents/chats/browser': browserAccess,
  ...BETWEEN,
};

export function handleAgentChatsRequest(req: IncomingMessage, res: ServerResponse, deps: AgentChatsDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const save = SAVES[path];
  if (save === undefined) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  signedRequest(req, deps, BODY_MAX)
    .then(({ identity, body }) => save(deps, identity, body))
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      if (err instanceof PostLimit) sendJson(req, res, 429, { error: err.message, code: err.code });
      else agentFailure(req, res, err, 'agent-chats');
    });
  return true;
}
