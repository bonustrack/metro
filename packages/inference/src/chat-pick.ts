import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_MODEL_HEADER, chatModelFromText, type ChatModel } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { fallbackModel, notePickRefused } from './fallback.js';
import { GatewayError, sendError, type Refusal } from './forward.js';
import { connectionOf, helperSetup, notReady, type Connection, type ModelSetup, type Route } from './model-config.js';

export type PickedBy = 'chat' | 'worker';

const MALFORMED = `metro gateway: ${CHAT_MODEL_HEADER} must name an account and a model as <account id>/<model id>.`;
const NOT_OURS = "metro gateway: the model picked for this chat is not on an account this agent's Gateway route uses (the route may have changed). Pick another model under the message box.";

function headerOf(req: IncomingMessage): string | null {
  const raw = req.headers[CHAT_MODEL_HEADER];
  if (raw === undefined) return null;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function takeChatPick(req: IncomingMessage): ChatModel | null {
  const text = headerOf(req);
  Reflect.deleteProperty(req.headers, CHAT_MODEL_HEADER);
  if (text === null) return null;
  const pick = chatModelFromText(text);
  if (pick === null) throw new GatewayError(400, 'invalid_request_error', MALFORMED);
  return pick;
}

const notNow = (label: string, reason: string): string =>
  `metro gateway: the model picked for this chat cannot answer now (${label}: ${reason}). Pick another model under the message box. No other model answered in its place.`;

const skippedByWorkers = (connection: Connection, setup: ModelSetup): boolean => helperSetup(setup) !== null || connection.provider === 'gemini';

export function pickedRoute(pick: ChatModel, setup: ModelSetup, requested: string, worker = false): Route | null {
  const connection = connectionOf(setup, pick.connection);
  if (connection === null) throw new GatewayError(400, 'invalid_request_error', NOT_OURS);
  if (worker && skippedByWorkers(connection, setup)) return null;
  const route = { connection, model: fallbackModel(requested, connection, pick.model) };
  const reason = notReady(route);
  if (reason === null) return route;
  log.info({ connection: connection.label, reason }, 'gateway: the model picked for this chat cannot answer now, so the chat gets an error and no other model answers');
  throw new GatewayError(400, 'invalid_request_error', notNow(connection.label, reason));
}

const REFUSED: Record<number, string> = {
  401: 'refused its sign-in. Sign in to that account again on the Gateway page',
  402: 'has no credit left. Add credit to that account',
};

const OTHERWISE: Record<PickedBy, string> = {
  chat: 'pick another model under the message box',
  worker: 'start the worker with another model, or with none to use the default one',
};

function pickRefusal(route: Route, status: number, by: PickedBy): string {
  const what = REFUSED[status] ?? 'is at its limit for now. Try again later';
  return `metro gateway: ${route.connection.label} ${what}, or ${OTHERWISE[by]} (${route.model} answered ${String(status)}). No other model answered in its place.`;
}

export function refusePick(res: ServerResponse, route: Route, refusal: Refusal, by: PickedBy | null = null): void {
  notePickRefused(route, refusal.status, refusal.headers);
  sendError(res, 400, 'invalid_request_error', pickRefusal(route, refusal.status, by ?? 'chat'));
}
