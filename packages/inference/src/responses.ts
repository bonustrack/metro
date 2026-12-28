import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { chatModelFromText, type ChatModel } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { stringOf } from '@metro-labs/http/api-http';
import { currentAttempt, type OnCall } from './attempts.js';
import { pickedRoute, refusePick, takeChatPick } from './chat-pick.js';
import { errorOf, overLimit } from './codex-limits.js';
import { CACHE_OPTIONS, codexBase, codexCredential, codexHeaders, withFreshAccess, withoutRefused, type CodexDeps } from './codex.js';
import { sentEffort } from './effort.js';
import { noteFailure, siteOf } from './failures.js';
import { holdMark, noteAnswered, noteOverLimit } from './fallback.js';
import { forwardedHeaders, GatewayError, parseJson, pipeResponse, readBody, upstreamMessage, watchUpstream, type Watch } from './forward.js';
import { measured } from './measure.js';
import { connectionOf, notReady, primaryRoute, routeLabel, type CodexAccess, type ModelSetup, type Route } from './model-config.js';
import { noRoute } from './plan.js';
import { ResponsesTally } from './responses-stream.js';
import { noteUsageHeaders } from './usage.js';

const RESPONSES = '/v1/responses';
const OFFICIAL_FIELDS = ['prompt_cache_options', 'client_metadata'];
const OFFICIAL_DROP = new Set(['originator', 'user-agent', 'chatgpt-account-id', 'openai-beta']);
const CALLER_DROP = new Set(['authorization', 'cookie', 'x-api-key', 'forwarded', 'via']);
const DROP_PREFIXES = ['x-metro-', 'x-forwarded-'];
const LIMITS = new Set([402, 429]);
const LIMITED = 429;

interface ResponsesDeps {
  setup: () => ModelSetup;
  codex?: Partial<CodexDeps>;
  onCall?: OnCall;
  mayPick?: boolean;
  lend?: (connection: string) => Promise<ModelSetup>;
}

type Body = Record<string, unknown>;

interface Pass {
  req: IncomingMessage;
  body: Body;
  route: Route;
  picked: boolean;
  codex: CodexDeps;
  watch: Watch;
}

const noRefresh = (): Promise<null> => Promise.resolve(null);

const notCodex = (route: Route): GatewayError =>
  new GatewayError(400, 'invalid_request_error', `metro gateway: ${route.model} on ${route.connection.label} does not run in Codex: only the models of a Codex (ChatGPT) account do. Pick one of those under the message box.`);

function pickOf(req: IncomingMessage, body: Body, deps: ResponsesDeps): ChatModel | null {
  const pick = chatModelFromText(stringOf(body.model)) ?? takeChatPick(req);
  return deps.mayPick === false ? null : pick;
}

function pickedCodex(pick: ChatModel, setup: ModelSetup): Route | null {
  const connection = connectionOf(setup, pick.connection);
  if (connection !== null && connection.provider !== 'codex') throw notCodex({ connection, model: pick.model });
  return pickedRoute(pick, setup, pick.model);
}

function routeOf(pick: ChatModel | null, setup: ModelSetup): Route {
  const route = (pick === null ? primaryRoute(setup) : pickedCodex(pick, setup)) ?? noRoute();
  if (route.connection.provider !== 'codex') throw notCodex(route);
  const reason = notReady(route);
  if (reason !== null) throw new GatewayError(400, 'invalid_request_error', reason);
  return route;
}

const dropped = (name: string, access: CodexAccess): boolean =>
  CALLER_DROP.has(name) || DROP_PREFIXES.some((prefix) => name.startsWith(prefix)) || (access.method === 'chatgpt' && OFFICIAL_DROP.has(name));

function upstreamHeaders(req: IncomingMessage, access: CodexAccess): Record<string, string> {
  const own = Object.fromEntries(Object.entries(forwardedHeaders(req)).filter(([name]) => !dropped(name, access)));
  return { ...codexHeaders(access, own['session-id'] ?? randomUUID()), ...own, ...codexCredential(access) };
}

function sentBody(body: Body, model: string, access: CodexAccess, open: readonly string[]): Body {
  if (access.method === 'code') return { ...body, model };
  const kept = Object.fromEntries(Object.entries(body).filter(([key]) => !OFFICIAL_FIELDS.includes(key) || open.includes(key)));
  const cache = open.includes('prompt_cache_options') && kept.prompt_cache_options === undefined ? { prompt_cache_options: CACHE_OPTIONS } : {};
  return { ...kept, model, ...cache };
}

function post(pass: Pass, access: CodexAccess, open: readonly string[]): Promise<Response> {
  const sent = sentBody(pass.body, pass.route.model, access, open);
  currentAttempt()?.effortSent(sentEffort(sent));
  return (pass.codex.fetchImpl ?? fetch)(`${codexBase(access, pass.codex)}/responses`, {
    method: 'POST',
    headers: upstreamHeaders(pass.req, access),
    body: JSON.stringify(sent),
    signal: pass.watch.signal,
    redirect: 'manual',
  });
}

const reach = (pass: Pass): Promise<Response> =>
  withFreshAccess(pass.route.connection, pass.codex, (conn, access) => withoutRefused(conn, access.method === 'chatgpt' ? OFFICIAL_FIELDS : [], (open) => post(pass, access, open)));

async function refused(res: ServerResponse, upstream: Response, pass: Pass): Promise<void> {
  const text = await upstream.text();
  const error = errorOf(text);
  const message = upstreamMessage(text, `OpenAI answered ${String(upstream.status)}`);
  noteFailure(siteOf(pass.route), { code: stringOf(error.code) || stringOf(error.type), message, status: upstream.status }, 'gateway: Codex refused the request');
  const over = overLimit(error, upstream.headers);
  if (over !== null) noteOverLimit(pass.route, over.resetAt);
  const status = over === null ? upstream.status : LIMITED;
  if (pass.picked && LIMITS.has(status)) {
    currentAttempt()?.answered(status);
    pass.watch.stop();
    refusePick(res, pass.route, { status, headers: upstream.headers });
    return;
  }
  await pipeResponse(new Response(text, { status: upstream.status, headers: upstream.headers }), res, pass.watch, { ownCredential: true, verbatim: true });
}

const cancelled = (res: ServerResponse): boolean => res.destroyed && !res.writableFinished;

async function passThrough(res: ServerResponse, pass: Pass): Promise<void> {
  const upstream = await reach(pass);
  noteUsageHeaders('codex', pass.route.connection.id, upstream.headers);
  if (!upstream.ok) {
    await refused(res, upstream, pass);
    return;
  }
  const streaming = pass.body.stream === true || (upstream.headers.get('content-type') ?? '').startsWith('text/event-stream');
  const tally = new ResponsesTally(siteOf(pass.route), streaming, () => cancelled(res));
  await pipeResponse(upstream, res, pass.watch, { ownCredential: true, scanner: tally, verbatim: true });
  if (tally.overLimit !== null) noteOverLimit(pass.route, tally.overLimit.resetAt);
}

export async function answerResponses(req: IncomingMessage, res: ServerResponse, deps: ResponsesDeps): Promise<void> {
  const body = parseJson(await readBody(req));
  const pick = pickOf(req, body, deps);
  const setup = pick === null || deps.lend === undefined ? deps.setup() : await deps.lend(pick.connection);
  const route = routeOf(pick, setup);
  log.info({ route: routeLabel(route), connection: route.connection.label, path: RESPONSES }, 'gateway: routing');
  const mark = holdMark();
  const codex: CodexDeps = { refresh: noRefresh, ...deps.codex };
  await measured(res, { path: RESPONSES, lane: 'main', kind: 'main', held: [] }, route, 0, deps.onCall, (out) =>
    passThrough(out, { req, body, route, picked: pick !== null, codex, watch: watchUpstream(out) }),
  );
  noteAnswered(route, res.statusCode, mark);
}
