import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_MCP_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { cameThroughProxy, headerText } from '@metro-labs/http/api-http';
import { pipeResponse, readBody, watchUpstream } from '@metro-labs/inference/forward';
import { sendGoogleError } from '@metro-labs/inference/gemini-api';
import { workerHeaders, type WorkerSide } from './worker-side.js';
import type { PrivateUsage } from './private-usage.js';

export const GEMINI_PREFIX = '/gemini/';

const TARGET_RE = /^\/gemini\/([^/?]+)\/([^/?]+)\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/v1beta\/models(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}:[A-Za-z]{1,64})?)(\?.*)?$/;
const BEARER = 'Bearer ';
const PASSED: readonly string[] = ['content-type', 'accept'];
const NOT_FOUND = 'metro: this is not a Gemini address of this agent.';
const NO_KEY = "metro: Gemini is reached here only with this agent's key in Authorization, on this machine or the runner's link.";
const NOT_ALLOWED = 'metro: Metro relays only GET and POST calls to Gemini.';
const NOT_LINKED = 'metro: this agent is not linked to its organization yet, so agy cannot reach Gemini.';
const NO_GATEWAY = 'metro: this Metro has no model gateway, since METRO_GATEWAY_URL is empty or not an https url.';
const NOT_ACCEPTED = 'metro: gateway.metro.box did not accept this agent yet. It registers again; try again in a moment.';
const UNREACHABLE = 'metro: gateway.metro.box could not be reached. Try again in a moment.';

export interface GeminiRelayDeps {
  url: string | null;
  identify: (key: string) => boolean;
  token: () => string | null;
  reregister: () => void;
  chatAskers?: (chat: string) => string[];
  privateChat?: (chat: string) => boolean;
  usage?: PrivateUsage;
  workers?: WorkerSide;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

interface Target {
  chat: string;
  connection: string;
  model: string;
  rest: string;
  query: string;
}

function targetOf(path: string): Target | null {
  const found = TARGET_RE.exec(path);
  const chat = parseId(found?.[1]);
  const connection = parseId(found?.[2]);
  if (found === null || chat === null || connection === null) return null;
  return { chat, connection, model: found[3] ?? '', rest: found[4] ?? '', query: found[5] ?? '' };
}

function keyOf(req: IncomingMessage): string {
  const given = headerText(req, 'authorization');
  return given.startsWith(BEARER) ? given.slice(BEARER.length).trim() : '';
}

function refusalOf(req: IncomingMessage, target: Target | null, deps: GeminiRelayDeps): [number, string] | null {
  if (cameThroughProxy(req)) return [401, NO_KEY];
  const key = keyOf(req);
  if (key === '' || !deps.identify(key)) return [401, NO_KEY];
  if (target === null) return [404, NOT_FOUND];
  return req.method === 'GET' || req.method === 'POST' ? null : [405, NOT_ALLOWED];
}

function upstreamHeaders(req: IncomingMessage, target: Target, token: string, deps: GeminiRelayDeps): Record<string, string> {
  const own = Object.fromEntries(PASSED.flatMap((name) => (headerText(req, name) === '' ? [] : [[name, headerText(req, name)]])));
  const worker = workerHeaders(target.chat, deps.workers);
  if (worker !== null) return { ...own, ...worker, authorization: `Bearer ${token}` };
  const users = deps.chatAskers?.(target.chat) ?? [];
  return { ...own, ...(deps.privateChat?.(target.chat) === true ? {} : { [CHAT_MCP_HEADER]: target.chat }), ...(users.length === 0 ? {} : { [CHAT_USERS_HEADER]: users.join(',') }), authorization: `Bearer ${token}` };
}

function gatewayOf(deps: GeminiRelayDeps): { url: string; token: string } | string {
  if (deps.url === null) return NO_GATEWAY;
  const token = deps.token();
  return token === null ? NOT_LINKED : { url: deps.url, token };
}

function noteUse(req: IncomingMessage, upstream: Response, chat: string, deps: GeminiRelayDeps): void {
  if (deps.privateChat?.(chat) === true) deps.usage?.note(chat, req, upstream);
}

async function relay(req: IncomingMessage, res: ServerResponse, target: Target, deps: GeminiRelayDeps): Promise<void> {
  const gateway = gatewayOf(deps);
  if (typeof gateway === 'string') {
    req.resume();
    sendGoogleError(res, 503, gateway);
    return;
  }
  const body = req.method === 'POST' ? await readBody(req) : undefined;
  const watch = watchUpstream(res);
  let upstream: Response;
  try {
    upstream = await (deps.fetch ?? fetch)(`${gateway.url}/v1/gemini/${target.connection}/${target.model}${target.rest}${target.query}`, {
      method: req.method ?? 'GET',
      headers: upstreamHeaders(req, target, gateway.token, deps),
      ...(body === undefined ? {} : { body: new Uint8Array(body) }),
      signal: watch.signal,
      redirect: 'manual',
    });
  } catch (err) {
    watch.stop();
    log.warn({ err: errMsg(err) }, 'gateway: gateway.metro.box could not be reached for a Gemini call of agy');
    sendGoogleError(res, 502, UNREACHABLE);
    return;
  }
  if (upstream.status === 401) {
    await upstream.body?.cancel();
    watch.stop();
    deps.reregister();
    sendGoogleError(res, 503, NOT_ACCEPTED);
    return;
  }
  await pipeResponse(upstream, res, watch, { verbatim: true }).finally(() => { noteUse(req, upstream, target.chat, deps); });
}

export function handleGeminiRelay(req: IncomingMessage, res: ServerResponse, path: string, deps: GeminiRelayDeps): void {
  const target = targetOf(path);
  const refused = refusalOf(req, target, deps);
  if (refused !== null || target === null) {
    req.resume();
    sendGoogleError(res, ...(refused ?? [404, NOT_FOUND]));
    return;
  }
  relay(req, res, target, deps).catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'gateway: relaying a Gemini call of agy failed');
    if (!res.headersSent) sendGoogleError(res, 502, UNREACHABLE);
    else res.end();
  });
}
