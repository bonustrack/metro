import type { IncomingMessage } from 'node:http';
import type { ChatModel } from '@metro-labs/core/chat';
import { WORKER_MODEL } from '@metro-labs/core/worker-choice';
import { pickedRoute, type PickedBy } from './chat-pick.js';
import { helperRequest, requestKind, type RequestKind } from './effort.js';
import type { HeldRoute } from './attempts.js';
import { chainOf, walkOf, type Lane, type Walk } from './fallback.js';
import { GatewayError } from './forward.js';
import { helperSetup, pinnedRoute, resolveRoute, type ModelSetup, type Route } from './model-config.js';
import { namedChoice, WORKERS, type Chosen } from './named.js';
import { workerPick, type WorkerAccess } from './worker-pick.js';

const NO_ROUTE = "metro gateway: no model is set up for this agent yet: enroll it with its organization and choose a model on the organization's Gateway page";

export const noRoute = (): never => {
  throw new GatewayError(503, 'api_error', NO_ROUTE);
};

export interface Plan {
  lane: Lane;
  kind: RequestKind;
  head: Route;
  routes: Route[];
  held: HeldRoute[];
  scope: string;
  picked: PickedBy | null;
}

export interface PlanDeps {
  named?: boolean;
  scope?: string;
  workers?: WorkerAccess;
}

function chosenChain(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string): Chosen {
  const helpers = helperRequest(req, sent) ? helperSetup(setup) : null;
  if (helpers === null) return { lane: 'main', setup, primary: resolveRoute(requested, setup) ?? noRoute() };
  return { lane: 'helpers', setup: helpers, primary: pinnedRoute(requested, helpers) ?? noRoute() };
}

const kindOf = (req: IncomingMessage, sent: Record<string, unknown>, named: boolean, requested: string): RequestKind => {
  if (!named) return requestKind(req, sent);
  return requested === WORKERS ? 'subagent' : 'main';
};

const forWorkers = (req: IncomingMessage, sent: Record<string, unknown>, named: boolean, requested: string): boolean => (named ? requested === WORKERS : helperRequest(req, sent));

function leadOf(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string, named: boolean, pick: ChatModel | null): Route | null {
  return pick === null ? null : pickedRoute(pick, setup, requested, !forWorkers(req, sent, named, requested));
}

interface Picked extends Walk {
  by: PickedBy;
}

async function pickOf(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string, named: boolean, pick: ChatModel | null, workers?: WorkerAccess): Promise<Picked | null> {
  const chat = requested === WORKER_MODEL ? null : leadOf(req, sent, setup, requested, named, pick);
  if (chat !== null) return { by: 'chat', routes: [chat], held: [] };
  const worker = named ? null : await workerPick(req, sent, setup, requested, workers);
  return worker === null ? null : { by: 'worker', ...worker };
}

export async function planOf(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string, deps: PlanDeps, pick: ChatModel | null): Promise<Plan> {
  const named = deps.named === true ? namedChoice(requested, setup) : null;
  const { lane, setup: chain, primary } = named ?? chosenChain(req, sent, setup, requested);
  const picked = await pickOf(req, sent, setup, requested, named !== null, pick, deps.workers);
  const scope = deps.scope ?? '';
  const base = { lane, kind: kindOf(req, sent, named !== null, requested) };
  if (picked === null) return { ...base, head: primary, ...walkOf(chainOf(primary, chain, requested)), scope, picked: null };
  return { ...base, head: picked.routes[0] ?? primary, routes: picked.routes, held: picked.held, scope: `${scope}\n${picked.by}`, picked: picked.by };
}
