import { startedPart } from '@metro-labs/core/chat-workers';
import { BROWSER_PATH } from '@metro-labs/core/browser';
import { PHONE_BROWSER_PATH } from '@metro-labs/core/phone-browser';
import { chatPartOf, replyStateOf, thoughtOf, tokensOf, turnEventOf, underOf, type ChatEffort, type ChatModel, type ChatPart, type ReplyState, type TurnEvent } from '@metro-labs/core/chat';
import type { ChatDecision } from '@metro-labs/core/chat-question';
import { baseFromSegment } from '../auth/daemon.js';
import { filled, isRecord } from '../read.js';
import { toModelUses, type ChatModelUse } from './chat-spend.js';
import { answerError, AuthError, call, callRaw, ForbiddenError, JSON_HEADERS, NotFoundError } from './client.js';
import { readEventStream, type StreamMessage } from './event-stream.js';

export type Delivery = 'pending' | 'saved' | 'failed';

export interface TurnView {
  seq: number;
  delivery: Delivery;
  events: TurnEvent[];
  parts: ChatPart[] | null;
  done: boolean;
  state: ReplyState | null;
  error: string | null;
  answers: string[] | null;
  queued: string[] | null;
  tokens?: number;
}

export interface TurnStart {
  turn: string;
  queued: boolean;
}

export interface TurnChoice {
  effort?: ChatEffort;
  model?: ChatModel;
}

const turnsUrl = (host: string): string => `${baseFromSegment(host)}/api/chat/turns`;
const unexpected = (): Error => new Error('The agent sent an unexpected answer.');

const deliveryOf = (value: unknown): Delivery => (value === 'saved' || value === 'failed' ? value : 'pending');

const idsOf = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : null);

export function toTurnView(value: unknown): TurnView {
  if (!isRecord(value) || typeof value.seq !== 'number' || !Array.isArray(value.events)) throw unexpected();
  const parts = Array.isArray(value.parts) ? value.parts.map(chatPartOf).filter((p): p is ChatPart => p !== null) : null;
  return {
    seq: value.seq,
    delivery: deliveryOf(value.delivery),
    events: value.events.map(turnEventOf).filter((e): e is TurnEvent => e !== null),
    parts,
    done: value.done === true,
    state: replyStateOf(value.state),
    error: filled(value.error),
    answers: idsOf(value.answers),
    queued: idsOf(value.queued),
    ...tokensOf(value.tokens),
  };
}

const post = (host: string, path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> =>
  call({ method: 'POST', base: `${turnsUrl(host)}${path}`, headers: JSON_HEADERS, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });

export async function sendTurn(host: string, ticket: string, text: string, choice: TurnChoice = {}, context: string | null = null): Promise<TurnStart> {
  const body = await post(host, '', { ticket, text, ...choice, ...(context === null ? {} : { context }) });
  if (!isRecord(body) || typeof body.turn !== 'string') throw unexpected();
  return { turn: body.turn, queued: body.queued === true };
}

export async function pollTurn(host: string, turn: string, ticket: string, after: number, signal: AbortSignal): Promise<TurnView> {
  return toTurnView(await post(host, `/${turn}/events`, { ticket, after }, signal));
}

export const CHAT_BROWSER_SINCE = '0.1.0-beta.439';
export const PHONE_BROWSER_SINCE = '0.1.0-beta.449';
export const CHAT_STREAM_SINCE = '0.1.0-beta.390';

const STREAM_IDLE_MS = 40_000;
const STREAM_HEADERS: Readonly<Record<string, string>> = { ...JSON_HEADERS, accept: 'text/event-stream' };

export const streamRefused = (err: unknown): boolean => err instanceof ForbiddenError || err instanceof NotFoundError || err instanceof AuthError;

export interface StreamHandlers<T> {
  onOpen?: () => void;
  onView: (view: T) => boolean;
}

function viewOf<T>(message: StreamMessage, read: (value: unknown) => T): T {
  const value: unknown = JSON.parse(message.data);
  if (message.event !== 'failure') return read(value);
  throw answerError(isRecord(value) && typeof value.status === 'number' ? value.status : 500, value);
}

function stream<T>(url: string, body: Record<string, unknown>, signal: AbortSignal, read: (value: unknown) => T, handlers: StreamHandlers<T>): Promise<void> {
  const open = (opened: AbortSignal): Promise<Response> => callRaw({ method: 'POST', base: url, headers: STREAM_HEADERS, body: JSON.stringify(body), signal: opened });
  return readEventStream(open, (message) => handlers.onView(viewOf(message, read)), { signal, idleMs: STREAM_IDLE_MS, ...(handlers.onOpen === undefined ? {} : { onOpen: handlers.onOpen }) });
}

export function streamTurn(host: string, turn: string, ticket: string, after: number, signal: AbortSignal, handlers: StreamHandlers<TurnView>): Promise<void> {
  return stream(`${turnsUrl(host)}/${turn}/stream`, { ticket, after }, signal, toTurnView, handlers);
}

export async function stopTurn(host: string, turn: string, ticket: string): Promise<void> {
  await post(host, `/${turn}/stop`, { ticket });
}

export const CHAT_NOW_SINCE = '0.1.0-beta.424';

export async function nowTurn(host: string, turn: string, ticket: string): Promise<boolean> {
  const body = await post(host, `/${turn}/now`, { ticket });
  return isRecord(body) && body.now === true;
}

export const CHAT_WITHDRAW_SINCE = '0.1.0-beta.450';

export async function withdrawTurn(host: string, turn: string, ticket: string): Promise<boolean> {
  const body = await post(host, `/${turn}/withdraw`, { ticket });
  return isRecord(body) && body.withdrawn === true;
}

export async function answerTurn(host: string, turn: string, ticket: string, approval: string, decision: ChatDecision): Promise<void> {
  await post(host, `/${turn}/answer`, { ticket, approval, ...decision });
}

export interface LiveWorker {
  id: string;
  worker: string | null;
  steps: number | null;
  now: string | null;
  thought?: string;
  since: number | null;
  tokens: number | null;
  under?: Record<string, number>;
}

export interface LivePost {
  id: string;
  parts: ChatPart[];
  done: boolean;
  state: ReplyState | null;
  delivery: Delivery;
  since: number | null;
  tokens?: number;
}

export interface LiveView {
  browser?: string;
  seq: number;
  alive: boolean;
  workers: LiveWorker[];
  post: LivePost | null;
  models?: ChatModelUse[];
}

const liveUrl = (host: string): string => `${baseFromSegment(host)}/api/chat/live`;

const partsOf = (value: unknown): ChatPart[] => (Array.isArray(value) ? value.map(chatPartOf).filter((p): p is ChatPart => p !== null) : []);

const sinceOf = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null);

const liveWorkerOf = (value: unknown): LiveWorker | null =>
  isRecord(value) && typeof value.id === 'string'
    ? { id: value.id, worker: filled(value.worker), steps: typeof value.steps === 'number' ? value.steps : null, now: filled(value.now), ...thoughtOf(value.thought), since: sinceOf(value.since), tokens: sinceOf(value.tokens), ...underOf(value.under) }
    : null;

const livePostOf = (value: unknown): LivePost | null =>
  isRecord(value) && typeof value.id === 'string'
    ? { id: value.id, parts: partsOf(value.parts).map(startedPart), done: value.done === true, state: replyStateOf(value.state), delivery: deliveryOf(value.delivery), since: sinceOf(value.since), ...tokensOf(value.tokens) }
    : null;

export function toLiveView(value: unknown): LiveView {
  if (!isRecord(value) || typeof value.seq !== 'number') throw unexpected();
  const workers = Array.isArray(value.workers) ? value.workers.map(liveWorkerOf).filter((w): w is LiveWorker => w !== null) : [];
  const models = toModelUses(value.models);
  const browser = typeof value.browser === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value.browser) ? value.browser : null;
  return { ...(browser ? { browser } : {}), seq: value.seq, alive: value.alive === true, workers, post: livePostOf(value.post), ...(models.length === 0 ? {} : { models }) };
}

const livePost = (host: string, path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> =>
  call({ method: 'POST', base: `${liveUrl(host)}${path}`, headers: JSON_HEADERS, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });

async function socketUrl(host: string, path: string, ask: Record<string, string>): Promise<string> {
  const base = baseFromSegment(host);
  const body = await call({ method: 'POST', base: `${base}${path}/tickets`, headers: JSON_HEADERS, body: JSON.stringify(ask) });
  if (!isRecord(body) || typeof body.path !== 'string' || !body.path.startsWith(`${path}/`) || !/^[A-Za-z0-9_-]{43}$/.test(body.path.slice(path.length + 1))) throw unexpected();
  return `${base.replace(/^http/, 'ws')}${body.path}`;
}

export const browserSocketUrl = (host: string, ticket: string, id: string): Promise<string> => socketUrl(host, BROWSER_PATH, { ticket, id });
export const phoneBrowserUrl = (host: string, ticket: string): Promise<string> => socketUrl(host, PHONE_BROWSER_PATH, { ticket });

export async function pollLive(host: string, ticket: string, after: number, signal: AbortSignal): Promise<LiveView> {
  return toLiveView(await livePost(host, '', { ticket, after }, signal));
}

export function streamLive(host: string, ticket: string, after: number, signal: AbortSignal, handlers: StreamHandlers<LiveView>): Promise<void> {
  return stream(`${liveUrl(host)}/stream`, { ticket, after }, signal, toLiveView, handlers);
}

export async function stopLiveWorkers(host: string, ticket: string, worker: string | null = null): Promise<boolean> {
  const body = await livePost(host, '/stop', worker === null ? { ticket } : { ticket, worker });
  return isRecord(body) && body.stopping === true;
}

export async function answerLive(host: string, ticket: string, approval: string, decision: ChatDecision): Promise<void> {
  await livePost(host, '/answer', { ticket, approval, ...decision });
}
