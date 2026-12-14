import { chatPartOf, replyStateOf, turnEventOf, underOf, type ChatEffort, type ChatModel, type ChatPart, type ReplyState, type TurnEvent } from '@metro-labs/core/chat';
import { baseFromSegment } from '../auth/daemon.js';
import { timeoutSignal } from '../platform.js';
import { filled, isRecord } from '../read.js';
import { call, JSON_HEADERS } from './client.js';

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
  };
}

const post = (host: string, path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> =>
  call({ method: 'POST', base: `${turnsUrl(host)}${path}`, headers: JSON_HEADERS, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });

export async function sendTurn(host: string, ticket: string, text: string, choice: TurnChoice = {}): Promise<TurnStart> {
  const body = await post(host, '', { ticket, text, ...choice });
  if (!isRecord(body) || typeof body.turn !== 'string') throw unexpected();
  return { turn: body.turn, queued: body.queued === true };
}

export async function pollTurn(host: string, turn: string, ticket: string, after: number, signal: AbortSignal): Promise<TurnView> {
  return toTurnView(await post(host, `/${turn}/events`, { ticket, after }, signal));
}

export async function stopTurn(host: string, turn: string, ticket: string): Promise<void> {
  await post(host, `/${turn}/stop`, { ticket });
}

export async function answerTurn(host: string, turn: string, ticket: string, approval: string, allow: boolean): Promise<void> {
  await post(host, `/${turn}/answer`, { ticket, approval, allow });
}

const WORKER_READ_MS = 15_000;

export async function fetchWorkerParts(host: string, worker: string, ticket: string): Promise<ChatPart[]> {
  const body = await call({ method: 'POST', base: `${baseFromSegment(host)}/api/chat/workers/${encodeURIComponent(worker)}`, headers: JSON_HEADERS, body: JSON.stringify({ ticket }), signal: timeoutSignal(WORKER_READ_MS) });
  if (!isRecord(body) || !Array.isArray(body.parts)) throw unexpected();
  return body.parts.map(chatPartOf).filter((p): p is ChatPart => p !== null);
}

export interface LiveWorker {
  id: string;
  worker: string | null;
  steps: number | null;
  now: string | null;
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
}

export interface LiveView {
  seq: number;
  alive: boolean;
  workers: LiveWorker[];
  post: LivePost | null;
}

const liveUrl = (host: string): string => `${baseFromSegment(host)}/api/chat/live`;

const partsOf = (value: unknown): ChatPart[] => (Array.isArray(value) ? value.map(chatPartOf).filter((p): p is ChatPart => p !== null) : []);

const sinceOf = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null);

const liveWorkerOf = (value: unknown): LiveWorker | null =>
  isRecord(value) && typeof value.id === 'string'
    ? { id: value.id, worker: filled(value.worker), steps: typeof value.steps === 'number' ? value.steps : null, now: filled(value.now), since: sinceOf(value.since), tokens: sinceOf(value.tokens), ...underOf(value.under) }
    : null;

const livePostOf = (value: unknown): LivePost | null =>
  isRecord(value) && typeof value.id === 'string'
    ? { id: value.id, parts: partsOf(value.parts), done: value.done === true, state: replyStateOf(value.state), delivery: deliveryOf(value.delivery) }
    : null;

export function toLiveView(value: unknown): LiveView {
  if (!isRecord(value) || typeof value.seq !== 'number') throw unexpected();
  const workers = Array.isArray(value.workers) ? value.workers.map(liveWorkerOf).filter((w): w is LiveWorker => w !== null) : [];
  return { seq: value.seq, alive: value.alive === true, workers, post: livePostOf(value.post) };
}

const livePost = (host: string, path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> =>
  call({ method: 'POST', base: `${liveUrl(host)}${path}`, headers: JSON_HEADERS, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });

export async function pollLive(host: string, ticket: string, after: number, signal: AbortSignal): Promise<LiveView> {
  return toLiveView(await livePost(host, '', { ticket, after }, signal));
}

export async function stopLiveWorkers(host: string, ticket: string, worker: string | null = null): Promise<boolean> {
  const body = await livePost(host, '/stop', worker === null ? { ticket } : { ticket, worker });
  return isRecord(body) && body.stopping === true;
}

export async function answerLive(host: string, ticket: string, approval: string, allow: boolean): Promise<void> {
  await livePost(host, '/answer', { ticket, approval, allow });
}
