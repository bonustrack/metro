import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_TEXT_MAX, chatModelOf, isChatEffort, type ChatEffort, type ChatSender } from '@metro-labs/core/chat';
import { asidesOfContext, type ChatAside } from '@metro-labs/core/chat-mentions';
import { chatAnswersOf, type ChatDecision } from '@metro-labs/core/chat-question';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE } from '@metro-labs/http/approval-rules';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { textDigest, type ChatTicket } from '@metro-labs/http/chat-ticket';
import type { Browsers } from '../browser/browsers.js';
import type { Phones } from '../browser/phones.js';
import type { FilePulls } from './file-pulls.js';
import type { ChatFiles } from './files.js';
import { ephemeralHistoryOf } from './ephemeral.js';
import type { ChatGate } from './tickets.js';
import type { LiveView } from './live.js';
import { ChatStreams, type Feed } from './stream.js';
import type { ChatTurns, ChatTurnView } from './turns.js';

const START = '/api/chat/turns';
const TURN = /^\/api\/chat\/turns\/([^/]+)\/(events|stop|now|withdraw|answer)$/;
const LIVE = /^\/api\/chat\/live(?:\/(stop|answer))?$/;
const EPHEMERAL_CLOSE = /^\/api\/chat\/ephemeral\/([A-Za-z0-9_-]{11})\/close$/;
const STREAM = /^\/api\/chat\/(?:turns\/([^/]+)|live)\/stream$/;
const WAIT_MS = 25_000;
const BODY_MAX = 512 * 1024;

export interface ChatApiDeps {
  gate: ChatGate;
  turns: ChatTurns;
  files: ChatFiles;
  pulls?: Pick<FilePulls, 'get'>;
  browsers?: Browsers;
  phones?: Phones;
  waitMs?: number;
  streams?: ChatStreams;
}

const STREAMS = new ChatStreams();

const field = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

const NO_TEXT = 'text must be the message metro.box kept';

const effortOf = (body: unknown): ChatEffort | null => {
  const effort = field(body, 'effort');
  return isChatEffort(effort) ? effort : null;
};

function asidesOf(body: unknown, ticket: ChatTicket): ChatAside[] {
  const context = field(body, 'context');
  if (context === undefined || context === null) return [];
  if (typeof context === 'string' && ticket.context !== null && textDigest(context) === ticket.context) return asidesOfContext(context);
  log.warn({ chat: ticket.chat, turn: ticket.message }, 'chat: what was said before this message is not what metro.box signed, so the agent gets the message alone');
  return [];
}

function startRun(deps: ChatApiDeps, ticket: ChatTicket & { message: string }, text: string, body: unknown): { turn: string } {
  const run = { id: ticket.message, after: parseId(field(body, 'message')) ?? ticket.message };
  deps.gate.spend(ticket, () => { deps.turns.run({ id: ticket.message, chat: ticket.chat, author: ticket.author, prompt: text, from: senderOf(ticket), asides: asidesOf(body, ticket), run }); });
  return { turn: ticket.message };
}

async function start(req: IncomingMessage, deps: ChatApiDeps): Promise<{ turn: string; queued?: true }> {
  const caller = await deps.gate.caller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const text = field(body, 'text');
  if (typeof text !== 'string' || text.length > CHAT_TEXT_MAX) throw new ApiError(NO_TEXT, 400);
  const ticket = await deps.gate.send(field(body, 'ticket'), caller, text, field(body, 'message'), field(body, 'files'));
  const ephemeral = ticket.act === 'ephemeral';
  if (text.trim() === '' && ticket.files.length === 0) throw new ApiError(NO_TEXT, 400);
  await deps.turns.ready(ticket.chat, ephemeral);
  const { files, missing } = deps.files.ready(ticket.chat, ticket.message, ticket.files, ephemeral);
  const choice = ticket.guest ? {} : { effort: effortOf(body), model: chatModelOf(field(body, 'model')) };
  const history = ephemeral ? ephemeralHistoryOf(field(body, 'history')) : null;
  if (ticket.act === 'run') return startRun(deps, ticket, text, body);
  const { queued } = deps.gate.spend(ticket, () => deps.turns.start({ id: ticket.message, chat: ticket.chat, author: ticket.author, prompt: text, from: senderOf(ticket), files, missing, asides: ephemeral ? [] : asidesOf(body, ticket), ...(ephemeral ? { ephemeral: true, history } : {}), ...choice }));
  return { turn: ticket.message, ...(queued ? { queued: true as const } : {}) };
}

async function closeEphemeral(req: IncomingMessage, deps: ChatApiDeps, chat: string): Promise<{ closed: true }> {
  const ticket = await deps.gate.closing(field(await readJsonBody(req), 'ticket'));
  if (ticket.chat !== chat) throw new ApiError('This ticket is for another chat.', 403);
  deps.turns.closeEphemeral(chat);
  return { closed: true };
}

function senderOf(ticket: ChatTicket): ChatSender {
  if (ticket.authorGuest) return { name: ticket.name, email: ticket.email, guest: true };
  return { name: ticket.name, email: ticket.email, ...(ticket.admin ? { admin: true } : {}) };
}

interface Asked {
  body: unknown;
  ticket: ChatTicket;
}

type Use = 'read' | 'write';

async function ticketFor(req: IncomingMessage, deps: ChatApiDeps, use: Use): Promise<Asked> {
  const caller = await deps.gate.caller(req);
  const body = await readJsonBody(req, BODY_MAX);
  const token = field(body, 'ticket');
  return { body, ticket: use === 'read' ? await deps.gate.read(token, caller) : await deps.gate.check(token, caller) };
}

async function bodyOf(req: IncomingMessage, deps: ChatApiDeps, id: string, use: Use = 'write'): Promise<Asked> {
  const { body, ticket } = await ticketFor(req, deps, use);
  if (deps.turns.chatOf(id) !== ticket.chat) throw new ApiError('The agent has no reply in progress for this message.', 404);
  return { body, ticket };
}

const GUEST_ANSWER = 'Only a member of the organization answers an approval.';

function decisionOf(body: unknown, ticket: ChatTicket): { approval: string; decision: ChatDecision } {
  const approval = field(body, 'approval');
  const allow = field(body, 'allow');
  const given = field(body, 'answers');
  if (typeof approval !== 'string' || !APPROVAL_ID_RE.test(approval) || typeof allow !== 'boolean') throw new ApiError('approval and allow are required', 400);
  if (ticket.guest) throw new ApiError(GUEST_ANSWER, 403);
  const answers = given === undefined ? null : chatAnswersOf(given);
  if (given !== undefined && answers === null) throw new ApiError('answers must give each question a short text', 400);
  return { approval, decision: answers === null ? { allow } : { allow, answers } };
}

const afterOf = (body: unknown, none: number): number => {
  const raw = field(body, 'after');
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : none;
};

async function events(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<ChatTurnView> {
  return deps.turns.watch(id, afterOf((await bodyOf(req, deps, id, 'read')).body, 0), deps.waitMs ?? WAIT_MS);
}

async function stop(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ stopping: boolean }> {
  await bodyOf(req, deps, id);
  return { stopping: deps.turns.stop(id) };
}

async function now(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ now: boolean }> {
  await bodyOf(req, deps, id);
  return { now: deps.turns.now(id) };
}

async function withdraw(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ withdrawn: boolean }> {
  const { ticket } = await ticketFor(req, deps, 'write');
  return { withdrawn: await deps.turns.withdraw(id, ticket.chat, ticket.user) };
}

async function answer(req: IncomingMessage, deps: ChatApiDeps, id: string): Promise<{ answered: boolean }> {
  const { body, ticket } = await bodyOf(req, deps, id);
  const { approval, decision } = decisionOf(body, ticket);
  return { answered: deps.turns.answer(id, approval, decision, ticket.user) };
}

async function liveChat(req: IncomingMessage, deps: ChatApiDeps, use: Use = 'write'): Promise<Asked & { chat: string }> {
  const asked = await ticketFor(req, deps, use);
  return { chat: asked.ticket.chat, ...asked };
}

async function browserTicket(req: IncomingMessage, deps: ChatApiDeps): Promise<{ path: string }> {
  const { ticket, body } = await ticketFor(req, deps, 'read');
  if (!deps.browsers) throw new ApiError('Browser unavailable.', 404);
  return deps.browsers.mint(ticket, field(body, 'ticket'), field(body, 'id'));
}

async function phoneTicket(req: IncomingMessage, deps: ChatApiDeps): Promise<{ path: string }> {
  const { ticket } = await ticketFor(req, deps, 'write');
  if (!deps.phones) throw new ApiError('Phone browser unavailable.', 404);
  return deps.phones.mint(ticket);
}

async function liveView(req: IncomingMessage, deps: ChatApiDeps): Promise<LiveView> {
  const { chat, body } = await liveChat(req, deps, 'read');
  return deps.turns.watchLive(chat, afterOf(body, -1), deps.waitMs ?? WAIT_MS);
}

const turnKey = (view: ChatTurnView): string => JSON.stringify([view.seq, view.delivery, view.done, view.state, view.error, view.answers, view.queued]);

type Stream = (req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps) => Promise<void>;

const turnStream = (id: string): Stream => async (req, res, deps) => {
  const { body, ticket } = await bodyOf(req, deps, id, 'read');
  const feed: Feed<ChatTurnView> = { read: (after, waitMs) => deps.turns.watch(id, after, waitMs), key: turnKey, ended: (view) => view.done && view.delivery !== 'pending' };
  await (deps.streams ?? STREAMS).serve(req, res, feed, { after: afterOf(body, 0), expiresAt: ticket.expiresAt });
};

const liveStream: Stream = async (req, res, deps) => {
  const { chat, body, ticket } = await liveChat(req, deps, 'read');
  const feed: Feed<LiveView> = { read: (after, waitMs) => deps.turns.watchLive(chat, after, waitMs), key: (view) => String(view.seq), ended: () => false };
  await (deps.streams ?? STREAMS).serve(req, res, feed, { after: afterOf(body, -1), expiresAt: ticket.expiresAt });
};

function streamOf(path: string): Stream | null {
  const found = STREAM.exec(path);
  if (found === null) return null;
  return found[1] === undefined ? liveStream : turnStream(found[1]);
}

function serveStream(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps, stream: Stream): void {
  stream(req, res, deps).catch((err: unknown) => {
    if (res.headersSent) log.warn({ err: errMsg(err) }, 'chat: a live chat stream ended on an error');
    else apiFailure(req, res, err, 'chat');
  });
}

async function liveStop(req: IncomingMessage, deps: ChatApiDeps): Promise<{ stopping: boolean }> {
  const { chat, body } = await liveChat(req, deps);
  if (field(body, 'all') === true) return { stopping: deps.turns.stopAll(chat) };
  const worker = field(body, 'worker');
  return { stopping: deps.turns.stopWorkers(chat, typeof worker === 'string' ? worker : null) };
}

async function liveAnswer(req: IncomingMessage, deps: ChatApiDeps): Promise<{ answered: boolean }> {
  const { chat, body, ticket } = await liveChat(req, deps);
  const { approval, decision } = decisionOf(body, ticket);
  return { answered: deps.turns.answerLive(chat, approval, decision, ticket.user) };
}

const LIVE_HANDLERS: Record<string, Handler> = { '': liveView, stop: liveStop, answer: liveAnswer };

type Handler = (req: IncomingMessage, deps: ChatApiDeps) => Promise<unknown>;

const TURN_ACTIONS: Record<string, (req: IncomingMessage, deps: ChatApiDeps, id: string) => Promise<unknown>> = { events, stop, now, withdraw, answer };

function liveHandler(path: string): Handler | null | undefined {
  const live = LIVE.exec(path);
  return live === null ? undefined : (LIVE_HANDLERS[live[1] ?? ''] ?? null);
}

const PLAIN: Record<string, Handler> = { [START]: start, '/api/chat/browser/tickets': browserTicket, '/api/chat/phone-browser/tickets': phoneTicket };

function handlerOf(path: string): Handler | null {
  const plain = PLAIN[path];
  if (plain !== undefined) return plain;
  const closed = EPHEMERAL_CLOSE.exec(path);
  if (closed?.[1] !== undefined) return (req, deps) => closeEphemeral(req, deps, closed[1] ?? '');
  const live = liveHandler(path);
  if (live !== undefined) return live;
  const [, id = '', action = ''] = TURN.exec(path) ?? [];
  const step = TURN_ACTIONS[action];
  return step === undefined ? null : (req, deps) => step(req, deps, id);
}

export function handleChatRequest(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const stream = streamOf(path);
  const handler = stream === null ? handlerOf(path) : null;
  if (stream === null && handler === null) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  if (stream !== null) serveStream(req, res, deps, stream);
  else if (handler !== null) serveJson(req, res, deps, handler);
  return true;
}

function serveJson(req: IncomingMessage, res: ServerResponse, deps: ChatApiDeps, handler: Handler): void {
  handler(req, deps)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'chat');
    });
}
