import type { IncomingMessage, ServerResponse } from 'node:http';
import { WORKER_MODELS_PATH } from '@metro-labs/core/worker-choice';
import { parseJson, readBody, GatewayError } from '@metro-labs/inference/forward';
import { newId, parseId } from '@metro-labs/core/ids';
import { CALLS_MAX, CALLS_PATH } from '@metro-labs/core/call-ids';
import { errMsg, log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { heldText, type CallTags, type NewModelCall } from '@metro-labs/connectors/db/model-calls';
import type { AttemptCall, OnCall } from '@metro-labs/inference/attempts';
import type { CodexDeps } from '@metro-labs/inference/codex';
import { answerModels, type ModelDeps } from '@metro-labs/inference/gateway';
import { answerGeminiApi, geminiConnectionId, GEMINI_API_PATH, sendGoogleError, type GeminiDeps } from '@metro-labs/inference/gemini-api';
import { primaryRoute, type Connection, type ModelSetup } from '@metro-labs/inference/model-config';
import { callerScope, dropCredentials, keyOf, type Caller, type CallerOf } from './callers.js';
import { serveVideo, VIDEO_PATH, type VideoDeps } from './video.js';
import { callIds, callTags } from './call-tags.js';
import { guardChatPick, workerPermission, type AskersMayPick } from './chat-askers.js';
import { costMicros, type RoutewayPrices } from './prices.js';
import type { CallLog } from './recorder.js';
import type { Setups } from './setups.js';
import type { WindowSaver } from './windows.js';

const MESSAGES = '/v1/messages';
const RESPONSES = '/v1/responses';
const PATHS = new Set([VIDEO_PATH, WORKER_MODELS_PATH, CALLS_PATH, MESSAGES, '/v1/messages/count_tokens', '/v1/models', RESPONSES]);
const MODEL_MAX = 256;
const ONLY_BOXES = "metro gateway: only an agent's own runner reaches Gemini at this address; an access key cannot use it.";
const ONLY_AGENTS = "metro gateway: only an agent's own server reads its calls; an access key cannot.";
const NO_KEY = 'A Metro access key with the Gateway scope, or the agent token of a Metro, is required (x-api-key or Authorization: Bearer mcp_...). A revoked key no longer works.';

export type Upstreams = Pick<ModelDeps, 'anthropicBase' | 'bedrockBase' | 'openrouterBase' | 'routewayBase'> & {
  codex?: Omit<Partial<CodexDeps>, 'refresh' | 'caller'>;
  gemini?: Omit<Partial<GeminiDeps>, 'refresh'>;
};

export interface GatewayAppDeps {
  callerOf: CallerOf;
  askersMayPick: AskersMayPick;
  setups: Setups;
  video: VideoDeps;
  calls: CallLog;
  windows: WindowSaver;
  routeway: RoutewayPrices;
  now: () => number;
  upstreams?: Upstreams;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, type: string, message: string): void {
  sendJson(res, status, { type: 'error', error: { type, message } });
}

function rowOf(id: string, caller: Caller, call: AttemptCall, setup: ModelSetup, deps: GatewayAppDeps, tags: CallTags): NewModelCall {
  const conn = setup.connections.find((held) => held.id === call.connection);
  return {
    id,
    owner: caller.owner,
    agent: caller.agent,
    userId: caller.user,
    origin: caller.origin,
    token: caller.token,
    lane: call.lane,
    kind: caller.origin === 'key' ? 'external' : call.kind,
    connection: call.connection,
    provider: call.provider,
    model: call.model.slice(0, MODEL_MAX),
    attempt: call.attempt,
    outcome: call.outcome,
    status: call.status,
    inputTokens: call.tokens.input,
    outputTokens: call.tokens.output,
    cacheReadTokens: call.tokens.cacheRead,
    cacheWrite5mTokens: call.tokens.cacheWrite5m,
    cacheWrite1hTokens: call.tokens.cacheWrite1h,
    costMicros: costMicros(call, conn, deps.routeway),
    ms: call.ms,
    firstTokenMs: call.firstTokenMs,
    at: call.at,
    effort: call.effort,
    held: heldText(call.held),
    ...tags,
  };
}

function noRouteRow(caller: Caller, at: number, tags: CallTags): NewModelCall {
  return {
    id: newId(),
    owner: caller.owner,
    agent: caller.agent,
    userId: caller.user,
    origin: caller.origin,
    token: caller.token,
    lane: 'main',
    kind: caller.origin === 'key' ? 'external' : 'main',
    connection: null,
    provider: null,
    model: '',
    attempt: 0,
    outcome: 'no_route',
    status: 503,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    costMicros: null,
    ms: 0,
    firstTokenMs: null,
    at,
    effort: null,
    held: null,
    ...tags,
  };
}

const MACHINE = process.env.FLY_MACHINE_ID ?? '';

const threadOf = (caller: Caller): string => (caller.token === null ? `agent ${caller.agent ?? ''}` : `key ${caller.token}`);

function noteCall(caller: Caller, call: AttemptCall): void {
  const { connection, lane, kind, attempt, status, ms, firstTokenMs, tokens, effort } = call;
  log.info({ ...(caller.agent === null ? { person: caller.user } : { agent: caller.agent }), machine: MACHINE, connection, lane, kind, effort, attempt, status, ms, firstTokenMs, input: tokens.input, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite5m + tokens.cacheWrite1h }, 'gateway: call');
}

const workerLends = async (tags: CallTags, allowed: () => Promise<boolean>): Promise<boolean> => tags.chat !== null && tags.worker !== null && (await allowed());

const isGeminiApi = (path: string): boolean => path.startsWith(`${GEMINI_API_PATH}/`);

function recorder(caller: Caller, setup: ModelSetup, deps: GatewayAppDeps, tags: CallTags, idOf: () => string): { onCall: OnCall; attempts: () => number } {
  let attempts = 0;
  const onCall = (call: AttemptCall): void => {
    attempts += 1;
    noteCall(caller, call);
    deps.windows.seen(caller.owner, call.connection);
    deps.calls.add(rowOf(idOf(), caller, call, setup, deps, tags));
  };
  return { onCall, attempts: () => attempts };
}

async function serveGeminiApi(req: IncomingMessage, res: ServerResponse, caller: Caller, deps: GatewayAppDeps, allowed: () => Promise<boolean>): Promise<void> {
  if (caller.origin !== 'box') {
    req.resume();
    sendGoogleError(res, 403, ONLY_BOXES);
    return;
  }
  const mayPick = await guardChatPick(req, caller, deps.askersMayPick, true);
  const tags = callTags(req, caller);
  const routed = await deps.setups.of(caller);
  const asked = geminiConnectionId(req.url ?? '');
  const setup = asked !== null && (await workerLends(tags, allowed)) ? await deps.setups.lend(caller, routed, asked) : routed;
  const refresh = (conn: Connection): Promise<Connection | null> => deps.setups.refresh(caller, conn);
  await answerGeminiApi(req, res, { setup: () => setup, onCall: recorder(caller, setup, deps, tags, callIds(res, caller, tags, req.method === 'POST')).onCall, mayPick, gemini: { ...deps.upstreams?.gemini, refresh } });
}

async function workerModels(req: IncomingMessage, res: ServerResponse, caller: Caller, deps: GatewayAppDeps, allowed: () => Promise<boolean>): Promise<void> {
  if (req.method !== 'POST' || !(await allowed())) {
    req.resume();
    sendError(res, 403, 'permission_error', 'Choosing a worker model requires Gateway access for everyone this chat answers. Use the default worker.');
    return;
  }
  try {
    const input = parseJson(await readBody(req));
    const setup = await deps.setups.of(caller);
    if (primaryRoute(setup) === null) throw new GatewayError(503, 'api_error', 'Choose a Gateway route before using workers.');
    if (input.access === true) sendJson(res, 200, { allowed: true });
    else if (typeof input.start === 'string') sendJson(res, 200, { ...(await deps.setups.start(caller, setup, input.start)) });
    else if (typeof input.check === 'string') {
      await deps.setups.workers(caller, setup, input.check);
      sendJson(res, 200, { choice: input.check });
    } else sendJson(res, 200, await deps.setups.search(caller, setup, input));
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    sendError(res, err.status, err.kind, err.message);
  }
}

async function serveCalls(req: IncomingMessage, res: ServerResponse, caller: Caller, deps: GatewayAppDeps): Promise<void> {
  if (req.method !== 'POST' || caller.origin !== 'box' || caller.agent === null) {
    req.resume();
    sendError(res, 403, 'permission_error', ONLY_AGENTS);
    return;
  }
  try {
    const { ids } = parseJson(await readBody(req));
    const asked = Array.isArray(ids) ? ids.slice(0, CALLS_MAX).flatMap((id) => parseId(id) ?? []) : [];
    sendJson(res, 200, { calls: await deps.calls.uses(caller.owner, caller.agent, asked) });
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    sendError(res, err.status, err.kind, err.message);
  }
}

async function serve(req: IncomingMessage, res: ServerResponse, path: string, deps: GatewayAppDeps): Promise<void> {
  const token = keyOf(req);
  const caller = token === null ? null : await deps.callerOf(token);
  if (caller === null) {
    req.resume();
    sendError(res, 401, 'authentication_error', NO_KEY);
    return;
  }
  dropCredentials(req);
  const allowed = workerPermission(req, caller, deps.askersMayPick);
  if (path === VIDEO_PATH) return serveVideo(req, res, caller, deps.video, allowed);
  if (path === WORKER_MODELS_PATH) return workerModels(req, res, caller, deps, allowed);
  if (path === CALLS_PATH) return serveCalls(req, res, caller, deps);
  if (isGeminiApi(path)) {
    await serveGeminiApi(req, res, caller, deps, allowed);
    return;
  }
  const mayPick = await guardChatPick(req, caller, deps.askersMayPick, path === RESPONSES);
  const tags = callTags(req, caller);
  const setup = await deps.setups.of(caller);
  const billing = { ...setup };
  const recorded = path === MESSAGES || path === RESPONSES;
  const { onCall, attempts } = recorder(caller, billing, deps, tags, callIds(res, caller, tags, recorded));
  if (recorded)
    res.once('close', () => {
      if (attempts() === 0 && res.statusCode === 503) deps.calls.add(noRouteRow(caller, deps.now(), tags));
    });
  const { codex, ...bases } = deps.upstreams ?? {};
  const refresh = (conn: Connection): Promise<Connection | null> => deps.setups.refresh(caller, conn);
  answerModels(req, res, path, {
    ...bases,
    setup: () => setup,
    onCall,
    scope: callerScope(caller),
    named: caller.origin === 'key',
    mayPick,
    workers: { allowed, routes: async (choice) => {
      const routes = await deps.setups.workers(caller, setup, choice);
      billing.connections = routes.map((route) => route.connection);
      return routes;
    } },
    lend: async (connection) => {
      if (!(await workerLends(tags, allowed))) return setup;
      const lent = await deps.setups.lend(caller, setup, connection);
      billing.connections = lent.connections;
      return lent;
    },
    codex: { ...codex, refresh, caller: threadOf(caller) },
  });
}

function handleHealth(res: ServerResponse): void {
  sendJson(res, 200, { status: 'ok', version: METRO_VERSION, uptime: Math.round(process.uptime()) });
}

export function handleRequest(req: IncomingMessage, res: ServerResponse, deps: GatewayAppDeps): void {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path === '/health' || path === '/healthz') {
    handleHealth(res);
    return;
  }
  if (!PATHS.has(path) && !isGeminiApi(path)) {
    req.resume();
    sendError(res, 404, 'not_found_error', 'not found');
    return;
  }
  serve(req, res, path, deps).catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'gateway: a request failed');
    if (!res.headersSent) sendError(res, 500, 'api_error', 'gateway.metro.box could not answer this request. Try again in a moment.');
    else res.end();
  });
}
