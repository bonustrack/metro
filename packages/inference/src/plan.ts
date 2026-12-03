import type { IncomingMessage } from 'node:http';
import type { ChatModel } from '@metro-labs/core/chat';
import { pickedRoute } from './chat-pick.js';
import { helperRequest, requestKind, type RequestKind } from './effort.js';
import { chainOf, ledBy, routesToTry, type Lane } from './fallback.js';
import { GatewayError } from './forward.js';
import { helperSetup, pinnedRoute, resolveRoute, type ModelSetup, type Route } from './model-config.js';
import { namedChoice, WORKERS, type Chosen } from './named.js';

const NO_ROUTE = "metro gateway: no model is set up for this agent yet: enroll it with its organization and choose a model on the organization's Gateway page";

const noRoute = (): never => {
  throw new GatewayError(503, 'api_error', NO_ROUTE);
};

export interface Plan {
  lane: Lane;
  kind: RequestKind;
  head: Route;
  routes: Route[];
  scope: string;
}

export interface PlanDeps {
  named?: boolean;
  scope?: string;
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
  if (pick === null) return null;
  const picked = pickedRoute(pick, setup, requested);
  return forWorkers(req, sent, named, requested) ? null : picked;
}

export function planOf(req: IncomingMessage, sent: Record<string, unknown>, setup: ModelSetup, requested: string, deps: PlanDeps, pick: ChatModel | null): Plan {
  const named = deps.named === true ? namedChoice(requested, setup) : null;
  const { lane, setup: chain, primary } = named ?? chosenChain(req, sent, setup, requested);
  const own = chainOf(primary, chain, requested);
  const picked = leadOf(req, sent, setup, requested, named !== null, pick);
  const scope = deps.scope ?? '';
  return {
    lane,
    kind: kindOf(req, sent, named !== null, requested),
    head: picked ?? primary,
    routes: routesToTry(picked === null ? own : ledBy(picked, own)),
    scope: picked === null ? scope : `${scope}\nchat`,
  };
}
