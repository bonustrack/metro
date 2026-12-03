import type { IncomingMessage } from 'node:http';
import { CHAT_MODEL_HEADER, chatModelFromText, type ChatModel } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { fallbackModel } from './fallback.js';
import { GatewayError } from './forward.js';
import { connectionOf, notReady, type ModelSetup, type Route } from './model-config.js';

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

export function pickedRoute(pick: ChatModel, setup: ModelSetup, requested: string): Route | null {
  const connection = connectionOf(setup, pick.connection);
  if (connection === null) throw new GatewayError(400, 'invalid_request_error', NOT_OURS);
  const route = { connection, model: fallbackModel(requested, connection, pick.model) };
  const reason = notReady(route);
  if (reason === null) return route;
  log.info({ connection: connection.label, reason }, "gateway: the model picked for this chat cannot answer now, so the route's own models answer");
  return null;
}
