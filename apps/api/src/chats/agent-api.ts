import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_QUEUE_MAX, chatReplyOf, type ChatReply } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { sendJson } from '@metro-labs/http/api-http';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { agentFailure, signedRequest, type AgentRequestDeps } from '../agent-request.js';
import type { Database } from '../db/client.js';
import { appendMessage, chatOf, messageOf, replaceReply, replyOf, userMessagesAmong, type ChatRow, type MessageRow } from '../db/chats.js';
import { sealBody } from './model.js';
import { keysOf, type ChatsDeps } from './read.js';

const PATH = '/api/agents/chats/reply';
const BODY_MAX = 640 * 1024;

export type AgentChatsDeps = ChatsDeps & AgentRequestDeps;

const NOT_FOUND = 'no such chat message for this agent';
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
  const found = await chatOf(db, identity.owner, chatId);
  const chat = found?.agent === identity.agent ? found : null;
  const asked = chat === null ? null : await messageOf(db, chat.id, messageId);
  if (chat === null || asked?.role !== 'user') throw new ApiError(NOT_FOUND, 404);
  if ((await userMessagesAmong(db, chat.id, answers)).size !== answers.length) throw new ApiError(NOT_FOUND, 404);
  return { chat, asked };
}

async function saveReply(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ id: string }> {
  const { reply, chatId, messageId, answers } = replyInput(body);
  const keys = keysOf(deps);
  const db = deps.db();
  const { chat, asked } = await askedOf(db, identity, chatId, messageId, answers);
  const now = deps.now();
  const kept = await replyOf(db, chat.id, asked.id);
  const id = kept?.id ?? newId();
  const sealed = sealBody(keys, chat.owner, chat.id, id, reply);
  if (kept === null) await appendMessage(db, { id, chat: chat.id, role: 'assistant', author: null, replyTo: asked.id, answeredBy: null, body: sealed, at: now }, answers);
  else await replaceReply(db, chat.id, id, sealed, now, answers);
  log.info({ chat: chat.id, agent: identity.agent, state: reply.state, parts: reply.parts.length, answers: answers.length }, 'chats: an agent reply was kept');
  return { id };
}

export function handleAgentChatsRequest(req: IncomingMessage, res: ServerResponse, deps: AgentChatsDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== PATH) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  signedRequest(req, deps, BODY_MAX)
    .then(({ identity, body }) => saveReply(deps, identity, body))
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      agentFailure(req, res, err, 'agent-chats');
    });
  return true;
}
