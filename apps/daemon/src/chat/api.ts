import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_TEXT_MAX, chatModelOf, isChatEffort, WORKER_ID_RE, type ChatEffort, type ChatPart } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE } from '@metro-labs/http/approval-rules';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import type { ChatFiles } from './files.js';
import type { ChatSessions } from './sessions.js';
import { chatCaller, type ChatGate } from './tickets.js';
import type { LiveView } from './live.js';
import type { ChatTurns, ChatTurnView } from './turns.js';

const START = '/api/chat/turns';
const TURN = /^\/api\/chat\/turns\/([^/]+)\/(events|stop|answer)$/;
const WORKER = /^\/api\/chat\/workers\/([^/]+)$/;
const LIVE = /^\/api\/chat\/live(?:\/(stop|answer))?$/;
const WAIT_MS = 25_000;
const BODY_MAX = 128 * 1024;

export interface ChatApiDeps {
  gate: ChatGate;
  turns: ChatTurns;
  files: ChatFiles;
  sessions: Pick<ChatSessions, 'load' | 'of'>;
  workers: (session: string, worker: string) => ChatPart[] | null;
  waitMs?: number;
}

const field = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

const NO_TEXT = 'text must be the message metro.box kept';

const effortOf = (body: unknown): ChatEffort | null => {
  const effort = field(body, 'effort');
  return isChatEffort(effort) ? effort : null;
};

async function start(req: IncomingMessage, deps: ChatApiDeps): Promise<{ turn: string; queued?: true }> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const text = field(body, 'text');
  if (typeof text !== 'string' || text.length > CHAT_TEXT_MAX) throw new ApiError(NO_TEXT, 400);
  const ticket = await deps.gate.send(field(body, 'ticket'), session.userId, text);
  if (text.trim() === '' && ticket.files.length === 0) throw new ApiError(NO_TEXT, 400);
  await deps.turns.ready(ticket.chat);
  const { files, missing } = deps.files.ready(ticket.chat, ticket.message, ticket.files);
  const { queued } = deps.gate.spend(ticket, () => deps.turns.start({ id: ticket.message, chat: ticket.chat, author: ticket.author, prompt: text, from: { name: ticket.name, email: ticket.email, ...(ticket.admin ? { admin: true } : {}) }, files, missing, effort: effortOf(body), model: chatModelOf(field(body, 'model')) }));
  return { turn: ticket.message, ...(queued ? { queued: true as const } : {}) };
}

interface Asked {
  body: unknown;
  user: string;
}

async function bodyOf(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<Asked> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const ticket = await deps.gate.check(field(body, 'ticket'), session.userId);
  if (deps.turns.chatOf(id) !== ticket.chat) throw new ApiError('The agent has no reply in progress for this message.', 404);
  return { body, user: ticket.user };
}

async function events(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<ChatTurnView> {
  const raw = field((await bodyOf(req, deps, id)).body, 'after');
  const after = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : 0;
  return deps.turns.watch(id, after, deps.waitMs ?? WAIT_MS);
}

async function stop(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ stopping: boolean }> {
  await bodyOf(req, deps, id);
  return { stopping: deps.turns.stop(id) };
}

async function answer(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ answered: boolean }> {
  const { body, user } = await bodyOf(req, deps, id);
  const approval = field(body, 'approval');
  const allow = field(body, 'allow');
  if (typeof approval !== 'string' || !APPROVAL_ID_RE.test(approval) || typeof allow !== 'boolean') throw new ApiError('approval and allow are required', 400);
  return { answered: deps.turns.answer(id, approval, allow, user) };
}

async function workerSteps(req: IncomingMessage, deps: ChatApiDeps, worker: string): Promise<{ parts: ChatPart[] }> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const ticket = await deps.gate.check(field(body, 'ticket'), session.userId);
  if (!WORKER_ID_RE.test(worker)) throw new ApiError('that is not a worker id', 400);
  await deps.sessions.load(ticket.chat);
  const kept = deps.sessions.of(ticket.chat);
  const parts = kept === null ? null : deps.workers(kept, worker);
  if (parts === null) throw new ApiError('This worker is not on this server.', 404);
  return { parts };
}

async function liveChat(req: IncomingMessage, deps: ChatApiDeps): Promise<Asked & { chat: string }> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const ticket = await deps.gate.check(field(body, 'ticket'), session.userId);
  return { chat: ticket.chat, body, user: ticket.user };
}

async function liveView(req: IncomingMessage, deps: ChatApiDeps): Promise<LiveView> {
  const { chat, body } = await liveChat(req, deps);
  const raw = field(body, 'after');
  const after = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : -1;
  return deps.turns.watchLive(chat, after, deps.waitMs ?? WAIT_MS);
}

async function liveStop(req: IncomingMessage, deps: ChatApiDeps): Promise<{ stopping: boolean }> {
  const { chat, body } = await liveChat(req, deps);
  const worker = field(body, 'worker');
  return { stopping: deps.turns.stopWorkers(chat, typeof worker === 'string' ? worker : null) };
}

async function liveAnswer(req: IncomingMessage, deps: ChatApiDeps): Promise<{ answered: boolean }> {
  const { chat, body, user } = await liveChat(req, deps);
  const approval = field(body, 'approval');
  const allow = field(body, 'allow');
  if (typeof approval !== 'string' || !APPROVAL_ID_RE.test(approval) || typeof allow !== 'boolean') throw new ApiError('approval and allow are required', 400);
  return { answered: deps.turns.answerLive(chat, approval, allow, user) };
}

const LIVE_HANDLERS: Record<string, Handler> = { '': liveView, stop: liveStop, answer: liveAnswer };

type Handler = (req: IncomingMessage, deps: ChatApiDeps) => Promise<unknown>;

function liveHandler(path: string): Handler | null | undefined {
  const live = LIVE.exec(path);
  return live === null ? undefined : (LIVE_HANDLERS[live[1] ?? ''] ?? null);
}

function handlerOf(path: string): Handler | null {
  if (path === START) return start;
  const live = liveHandler(path);
  if (live !== undefined) return live;
  const worker = WORKER.exec(path)?.[1];
  if (worker !== undefined) return (req, deps) => workerSteps(req, deps, worker);
  const [, id = '', action] = TURN.exec(path) ?? [];
  if (action === 'events') return (req, deps) => events(req, deps, id);
  if (action === 'stop') return (req, deps) => stop(req, deps, id);
  return action === 'answer' ? (req, deps) => answer(req, deps, id) : null;
}

export function handleChatRequest(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps): boolean {
  const handler = handlerOf((req.url ?? '').split('?')[0] ?? '');
  if (handler === null) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  handler(req, deps)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'chat');
    });
  return true;
}
