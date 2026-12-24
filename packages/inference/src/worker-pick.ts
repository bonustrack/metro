import type { IncomingMessage } from 'node:http';
import { WORKER_MODEL, workerChoice } from '@metro-labs/core/worker-choice';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { helperRequest, textsOf, workerTurn } from './effort.js';
import { walkOf, type Walk } from './fallback.js';
import { GatewayError } from './forward.js';
import { notReady, prefixedModel, routeConnections, runnerModel, type ModelSetup, type Provider, type Route } from './model-config.js';

const CLAUDE = 'claude-';
const INSTEAD = "Start the worker with another model, or with none to use the route's worker models. No other model answered in its place.";

const notOnRoute = (model: string): string => `metro gateway: this worker asked for the model ${model}, but no account on this agent's Gateway route runs it (a Claude model needs an Anthropic account on the route). ${INSTEAD}`;

const notNow = (model: string, label: string, reason: string): string => `metro gateway: this worker asked for the model ${model}, which cannot answer now (${label}: ${reason}). ${INSTEAD}`;

interface Asked {
  provider: Provider;
  model: string;
}

function askedOf(requested: string): Asked | null {
  const prefixed = prefixedModel(requested);
  if (prefixed !== null) return prefixed;
  return requested.startsWith(CLAUDE) ? { provider: 'anthropic', model: requested } : null;
}

function askedByWorker(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string): Asked | null {
  const main = runnerModel(setup);
  if (main === null || requested === main) return null;
  return helperRequest(req, sent) && workerTurn(sent) ? askedOf(requested) : null;
}

function refuse(requested: string, first: Route | undefined): never {
  log.info({ model: requested, connection: first?.connection.label ?? null }, 'gateway: the model a worker asked for cannot answer, so the worker gets an error and no other model answers');
  if (first === undefined) throw new GatewayError(400, 'invalid_request_error', notOnRoute(requested));
  throw new GatewayError(400, 'invalid_request_error', notNow(requested, first.connection.label, notReady(first) ?? ''));
}

export interface WorkerAccess {
  allowed: (kind: 'catalog' | 'route') => Promise<boolean>;
  routes: (choice: string) => Promise<Route[]>;
}

const denied = (): never => {
  throw new GatewayError(403, 'permission_error', 'metro gateway: worker model selection requires Gateway access for everyone this chat answers. Use the default worker.');
};

function exactChoice(sent: Record<string, unknown>): string {
  const first: unknown = Array.isArray(sent.messages) ? sent.messages[0] : null;
  const texts = isRecord(first) && first.role === 'user' ? textsOf(first.content) : [];
  const choices = texts.map(workerChoice).filter((choice) => choice !== null);
  const [choice] = choices;
  if (choice === undefined || choices.length !== 1) throw new GatewayError(400, 'invalid_request_error', 'metro gateway: the exact worker model is missing or ambiguous. Start a new metro-model worker with one choice from worker_models.');
  return choice;
}

async function catalogPick(req: IncomingMessage, sent: Record<string, unknown>, access: WorkerAccess | undefined): Promise<Walk> {
  if (access === undefined || !helperRequest(req, sent) || !(await access.allowed('catalog'))) return denied();
  const routes = await access.routes(exactChoice(sent));
  if (routes.length === 0) return denied();
  return walkOf(routes);
}

export async function workerPick(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string, access?: WorkerAccess): Promise<Walk | null> {
  if (requested === WORKER_MODEL) return catalogPick(req, sent, access);
  const asked = askedByWorker(req, sent, setup, requested);
  if (asked === null) return null;
  if (access !== undefined && !(await access.allowed('route'))) return denied();
  const routes = routeConnections(setup)
    .filter((connection) => connection.provider === asked.provider)
    .map((connection) => ({ connection, model: asked.model }));
  const ready = routes.filter((route) => notReady(route) === null);
  return ready.length > 0 ? walkOf(ready) : refuse(requested, routes[0]);
}
