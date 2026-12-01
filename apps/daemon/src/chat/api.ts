import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_TEXT_MAX, isChatEffort, WORKER_ID_RE, type ChatEffort, type ChatPart } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE } from '@metro-labs/http/approval-rules';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import type { ChatFiles } from './files.js';
import type { ChatSessions } from './sessions.js';
import { chatCaller, type ChatGate } from './tickets.js';
import type { ChatTurns } from './turns.js';
import type { Turn, TurnView } from './turn.js';

const START = '/api/chat/turns';
const TURN = /^\/api\/chat\/turns\/([^/]+)\/(events|stop|answer)$/;
const WORKER = /^\/api\/chat\/workers\/([^/]+)$/;
const WAIT_MS = 25_000;
const BODY_MAX = 128 * 1024;

export interface ChatApiDeps {
  gate: ChatGate;
  turns: ChatTurns;
  files: ChatFiles;
  sessions: ChatSessions;
  workers: (session: string, worker: string) => ChatPart[] | null;
  waitMs?: number;
}

const field = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

const NO_TEXT = 'text must be the message metro.box kept';

const effortOf = (body: unknown): ChatEffort | null => {
  const effort = field(body, 'effort');
  return isChatEffort(effort) ? effort : null;
};

async function start(req: IncomingMessage, deps: ChatApiDeps): Promise<{ turn: string }> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const text = field(body, 'text');
  if (typeof text !== 'string' || text.length > CHAT_TEXT_MAX) throw new ApiError(NO_TEXT, 400);
  const ticket = await deps.gate.send(field(body, 'ticket'), session.userId, text);
  if (text.trim() === '' && ticket.files.length === 0) throw new ApiError(NO_TEXT, 400);
  const { files, missing } = deps.files.ready(ticket.chat, ticket.message, ticket.files);
  const turn = deps.gate.spend(ticket, () => deps.turns.start({ id: ticket.message, chat: ticket.chat, prompt: text, from: { name: ticket.name, email: ticket.email, ...(ticket.admin ? { admin: true } : {}) }, files, missing, effort: effortOf(body) }));
  return { turn: turn.id };
}

async function turnOf(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ turn: Turn; body: unknown }> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const ticket = await deps.gate.check(field(body, 'ticket'), session.userId);
  const turn = deps.turns.find(id);
  if (turn?.chat !== ticket.chat) throw new ApiError('The agent has no reply in progress for this message.', 404);
  return { turn, body };
}

async function events(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<TurnView> {
  const { turn, body } = await turnOf(req, deps, id);
  const raw = field(body, 'after');
  const after = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : 0;
  await turn.changed(after, deps.waitMs ?? WAIT_MS);
  return turn.view(after);
}

async function stop(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ stopping: boolean }> {
  const { turn } = await turnOf(req, deps, id);
  return { stopping: deps.turns.stop(turn.id) };
}

async function answer(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ answered: boolean }> {
  const { turn, body } = await turnOf(req, deps, id);
  const approval = field(body, 'approval');
  const allow = field(body, 'allow');
  if (typeof approval !== 'string' || !APPROVAL_ID_RE.test(approval) || typeof allow !== 'boolean') throw new ApiError('approval and allow are required', 400);
  return { answered: deps.turns.answer(turn.id, approval, allow) };
}

async function workerSteps(req: IncomingMessage, deps: ChatApiDeps, worker: string): Promise<{ parts: ChatPart[] }> {
  const session = await chatCaller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const ticket = await deps.gate.check(field(body, 'ticket'), session.userId);
  if (!WORKER_ID_RE.test(worker)) throw new ApiError('that is not a worker id', 400);
  const kept = deps.sessions.of(ticket.chat);
  const parts = kept === null ? null : deps.workers(kept, worker);
  if (parts === null) throw new ApiError('This worker is not on this server.', 404);
  return { parts };
}

type Handler = (req: IncomingMessage, deps: ChatApiDeps) => Promise<unknown>;

function handlerOf(path: string): Handler | null {
  if (path === START) return start;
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
