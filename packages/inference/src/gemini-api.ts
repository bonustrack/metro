import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { availableModels, clientHeaders, CLIENT_NAME, CodeAssistError, generateBases, machineSessionId, methodUrl, requestId, type Bases } from '@metro-labs/http/antigravity';
import { stringOf } from '@metro-labs/http/api-http';
import { currentAttempt, type OnCall } from './attempts.js';
import { noteFailure, siteOf } from './failures.js';
import { holdMark, noteAnswered, notePickRefused } from './fallback.js';
import { GatewayError, providerStatus, readBody, upstreamMessage, watchUpstream, type Watch } from './forward.js';
import { GeminiApiAnswer, relayUnwrapped } from './gemini-api-answer.js';
import { measured } from './measure.js';
import { connectionOf, GEMINI_SIGN_IN, primaryRoute, type Connection, type GeminiAccess, type ModelSetup, type Route } from './model-config.js';

export const GEMINI_API_PATH = '/v1/gemini';

const TARGET_RE = /^\/v1\/gemini\/([^/?]+)\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/v1beta\/models(?:\/([A-Za-z0-9][A-Za-z0-9._-]{0,127}):([A-Za-z]{1,64}))?(?:\?.*)?$/;
const UPSTREAM: Readonly<Record<string, string>> = { streamGenerateContent: 'streamGenerateContent?alt=sse', generateContent: 'generateContent' };
const IMAGE_MODEL_RE = /^gemini-[a-z0-9.-]*image[a-z0-9.-]*$/;
const LEVEL_SUFFIX_RE = /^-(?:minimal|low|medium|high)$/;
const LIMITED = 429;
const STATUS_NAMES: Readonly<Record<number, string>> = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 405: 'INVALID_ARGUMENT', 429: 'RESOURCE_EXHAUSTED' };

const NOT_GEMINI_API = 'metro gateway: this is not a Gemini address Metro answers.';
const NOT_SERVED = 'metro gateway: Metro answers only the model list, generateContent and streamGenerateContent here.';
const WRONG_METHOD = 'metro gateway: the model list is read with GET and a model is called with POST.';
const NOT_OBJECT = "metro gateway: agy's request is not a JSON object.";
const NOT_OURS = "metro gateway: the model picked for this chat is not on an account this agent's Gateway route uses (the route may have changed). Pick another model under the message box.";
const NOT_ALLOWED = "metro gateway: someone this chat answers may not use the Gateway, so only the route's first model can answer here, and it is not this one.";
const RENEW_FAILED = "Google refused the Gemini sign-in and Metro could not renew it: sign in again on the organization's Gateway page.";

const notGemini = (conn: Connection): string => `metro gateway: ${conn.label} is not a Gemini account, so agy cannot use it. Pick a Gemini model under the message box.`;
const notChatModel = (asked: string, model: string): string =>
  `metro gateway: agy asked for ${asked}, but this chat answers with ${model}. Metro sends agy's calls only to the chat's model, and generate_image to an image model of the same account.`;

export interface GeminiDeps {
  base?: Bases;
  fetchImpl?: typeof fetch;
  refresh: (conn: Connection) => Promise<Connection | null>;
}

const geminiHeaders = (access: GeminiAccess, stream: boolean): Record<string, string> => ({
  authorization: `Bearer ${access.accessToken}`,
  'content-type': 'application/json',
  ...clientHeaders(),
  'x-machine-session-id': machineSessionId(access.project),
  ...(stream ? { accept: 'text/event-stream' } : {}),
});

export interface GeminiApiDeps {
  setup: () => ModelSetup;
  gemini?: Partial<GeminiDeps>;
  onCall?: OnCall;
  mayPick?: boolean;
}

interface Target {
  connection: string;
  model: string;
  asked: string | null;
  method: string | null;
}

interface Pass {
  raw: Buffer;
  model: string;
  method: string;
  conn: Connection;
  gemini: GeminiDeps;
  watch: Watch;
}

const noRefresh = (): Promise<null> => Promise.resolve(null);

const statusName = (status: number): string => STATUS_NAMES[status] ?? (status >= 500 ? 'UNAVAILABLE' : 'FAILED_PRECONDITION');

export function sendGoogleError(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error: { code: status, message, status: statusName(status) } }));
}

function targetOf(url: string): Target | null {
  const found = TARGET_RE.exec(url);
  const connection = parseId(found?.[1]);
  if (found === null || connection === null) return null;
  return { connection, model: found[2] ?? '', asked: found[3] ?? null, method: found[4] ?? null };
}

export const geminiConnectionId = (url: string): string | null => targetOf(url)?.connection ?? null;

function geminiConnection(deps: GeminiApiDeps, target: Target): Connection {
  const setup = deps.setup();
  const conn = connectionOf(setup, target.connection);
  if (conn === null) throw new GatewayError(400, 'invalid_request_error', NOT_OURS);
  if (conn.provider !== 'gemini') throw new GatewayError(400, 'invalid_request_error', notGemini(conn));
  const primary = primaryRoute(setup);
  if (deps.mayPick === false && (primary?.connection.id !== conn.id || primary.model !== target.model)) throw new GatewayError(400, 'invalid_request_error', NOT_ALLOWED);
  if (conn.gemini === null) throw new GatewayError(400, 'invalid_request_error', GEMINI_SIGN_IN);
  return conn;
}

function sentModel(target: Target): string {
  const asked = target.asked ?? target.model;
  if (asked === target.model || (target.model.startsWith(asked) && LEVEL_SUFFIX_RE.test(target.model.slice(asked.length)))) return target.model;
  if (IMAGE_MODEL_RE.test(asked)) return asked;
  throw new GatewayError(400, 'invalid_request_error', notChatModel(asked, target.model));
}

const listOptions = (gemini: GeminiDeps): Parameters<typeof availableModels>[1] => ({ ...(gemini.base === undefined ? {} : { bases: gemini.base }), ...(gemini.fetchImpl === undefined ? {} : { fetchImpl: gemini.fetchImpl }) });

const signedOut = (err: unknown): boolean => err instanceof CodeAssistError && err.status === 401;

async function accountModels(conn: Connection, gemini: GeminiDeps): Promise<string[]> {
  const list = async (access: GeminiAccess): Promise<string[]> => (await availableModels(access, listOptions(gemini))).map((model) => model.id);
  if (conn.gemini === null) return [];
  try {
    return await list(conn.gemini);
  } catch (err) {
    if (!signedOut(err)) throw err;
    const fresh = await gemini.refresh(conn);
    if (fresh?.gemini === null || fresh?.gemini === undefined) throw err;
    return list(fresh.gemini);
  }
}

const modelEntry = (id: string): Record<string, unknown> =>
  IMAGE_MODEL_RE.test(id)
    ? { name: `models/${id}`, baseModelId: id, displayName: id, supportedGenerationMethods: ['generateContent', 'streamGenerateContent'] }
    : { name: `models/${id}`, baseModelId: id, displayName: id, supportedGenerationMethods: ['generateContent', 'streamGenerateContent'], thinking: true };

async function answerList(res: ServerResponse, conn: Connection, model: string, gemini: GeminiDeps): Promise<void> {
  let images: string[] = [];
  try {
    images = (await accountModels(conn, gemini)).filter((id) => id !== model && IMAGE_MODEL_RE.test(id));
  } catch (err) {
    log.warn({ connection: conn.label, err: errMsg(err) }, "gateway: the Gemini account's model list could not be read, so agy is offered only the chat's model");
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ models: [model, ...images].map(modelEntry) }));
}

function envelope(pass: Pass, project: string): string {
  const head = JSON.stringify({ model: pass.model, project, userAgent: CLIENT_NAME, requestType: 'agent', requestId: requestId() });
  return `${head.slice(0, -1)},"request":${pass.raw.toString('utf8')}}`;
}

const post = (base: string, pass: Pass, access: GeminiAccess): Promise<Response> =>
  (pass.gemini.fetchImpl ?? fetch)(methodUrl(base, UPSTREAM[pass.method] ?? pass.method), {
    method: 'POST',
    headers: geminiHeaders(access, pass.method === 'streamGenerateContent'),
    body: envelope(pass, access.project),
    signal: pass.watch.signal,
    redirect: 'manual',
  });

const triesNext = (status: number): boolean => status >= 500 || status === LIMITED;

async function send(pass: Pass, access: GeminiAccess): Promise<Response> {
  const bases = generateBases(pass.gemini.base);
  let last: Response | null = null;
  for (const base of bases) {
    await last?.body?.cancel();
    try {
      last = await post(base, pass, access);
    } catch (err) {
      if (base === bases.at(-1) || pass.watch.signal.aborted) throw err;
      continue;
    }
    if (!triesNext(last.status)) return last;
  }
  if (last === null) throw new GatewayError(502, 'api_error', 'no Code Assist endpoint to call');
  return last;
}

async function reach(pass: Pass): Promise<Response> {
  if (pass.conn.gemini === null) throw new GatewayError(400, 'invalid_request_error', GEMINI_SIGN_IN);
  const first = await send(pass, pass.conn.gemini);
  if (first.status !== 401) return first;
  await first.body?.cancel();
  const fresh = await pass.gemini.refresh(pass.conn);
  if (fresh?.gemini === null || fresh?.gemini === undefined) throw new GatewayError(403, 'permission_error', RENEW_FAILED);
  return send(pass, fresh.gemini);
}

const REASON_CODE = /^[A-Z][A-Z0-9_]{2,63}$/;
const RETRY_DELAY = /^\d{1,7}(?:\.\d{1,9})?s$/;
const QUOTA_VALUE = /^[A-Za-z0-9][A-Za-z0-9./_-]{0,127}$/;
const QUOTA_KEYS = ['model', 'quota_metric', 'quota_limit', 'quota_location'];

function codesOf(detail: Record<string, unknown>): string[] {
  const metadata = isRecord(detail.metadata) ? detail.metadata : {};
  const quota = QUOTA_KEYS.flatMap((key) => {
    const value = metadata[key];
    return typeof value === 'string' && QUOTA_VALUE.test(value) ? [`${key}=${value}`] : [];
  });
  const reason = typeof detail.reason === 'string' && REASON_CODE.test(detail.reason) ? [detail.reason] : [];
  const delay = typeof detail.retryDelay === 'string' && RETRY_DELAY.test(detail.retryDelay) ? [`retry after ${detail.retryDelay}`] : [];
  return [...reason, ...quota, ...delay];
}

function googleRefusal(text: string): { code: string; reason?: string } {
  let error: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : {};
  } catch {
    return { code: '' };
  }
  const codes = (Array.isArray(error.details) ? error.details.filter(isRecord) : []).flatMap(codesOf);
  return { code: stringOf(error.status), ...(codes.length === 0 ? {} : { reason: codes.join('; ') }) };
}

async function relay(res: ServerResponse, pass: Pass, route: Route): Promise<void> {
  const upstream = await reach(pass);
  if (!upstream.ok) {
    const text = await upstream.text();
    noteFailure(siteOf(route), { ...googleRefusal(text), message: upstreamMessage(text, `Gemini answered ${String(upstream.status)}`), status: upstream.status }, 'gateway: Gemini refused the request');
    if (upstream.status === LIMITED) notePickRefused(route, LIMITED, upstream.headers);
    res.writeHead(providerStatus(upstream.status), { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(text);
    return;
  }
  const answer = new GeminiApiAnswer();
  if (pass.method === 'streamGenerateContent') {
    await relayUnwrapped(upstream, res, pass.watch, answer);
    return;
  }
  const text = answer.whole(await upstream.text());
  pass.watch.stop();
  answer.done();
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(text);
}

function levelOf(raw: Record<string, unknown>): string | null {
  const config = isRecord(raw.generationConfig) ? raw.generationConfig : {};
  const thinking = isRecord(config.thinkingConfig) ? config.thinkingConfig : {};
  return stringOf(thinking.thinkingLevel).toLowerCase() || null;
}

function bodyOf(raw: Buffer): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw.toString('utf8'));
    if (isRecord(parsed)) return parsed;
  } catch {
    throw new GatewayError(400, 'invalid_request_error', NOT_OBJECT);
  }
  throw new GatewayError(400, 'invalid_request_error', NOT_OBJECT);
}

async function generate(req: IncomingMessage, res: ServerResponse, target: Target, conn: Connection, deps: GeminiApiDeps): Promise<void> {
  const model = sentModel(target);
  const raw = await readBody(req);
  const body = bodyOf(raw);
  const route: Route = { connection: conn, model };
  log.info({ connection: conn.label, model, method: target.method }, 'gateway: agy calls Gemini');
  const mark = holdMark();
  await measured(res, { path: GEMINI_API_PATH, lane: 'main', kind: 'main', held: [] }, route, 0, deps.onCall, async (out) => {
    currentAttempt()?.effortSent(levelOf(body));
    await relay(out, { raw, model, method: target.method ?? '', conn, gemini: { refresh: noRefresh, ...deps.gemini }, watch: watchUpstream(out) }, route);
  });
  noteAnswered(route, res.statusCode, mark);
}

function refusalOf(req: IncomingMessage, target: Target): [number, string] | null {
  if (target.method !== null && !Object.hasOwn(UPSTREAM, target.method)) return [404, NOT_SERVED];
  const wanted = target.method === null ? 'GET' : 'POST';
  return req.method === wanted ? null : [405, WRONG_METHOD];
}

async function answer(req: IncomingMessage, res: ServerResponse, deps: GeminiApiDeps): Promise<void> {
  const target = targetOf(req.url ?? '');
  const refusal = target === null ? ([404, NOT_GEMINI_API] as [number, string]) : refusalOf(req, target);
  if (refusal !== null || target === null) {
    req.resume();
    sendGoogleError(res, ...(refusal ?? [404, NOT_GEMINI_API]));
    return;
  }
  const conn = geminiConnection(deps, target);
  if (target.method === null) {
    req.resume();
    await answerList(res, conn, target.model, { refresh: noRefresh, ...deps.gemini });
    return;
  }
  await generate(req, res, target, conn, deps);
}

export async function answerGeminiApi(req: IncomingMessage, res: ServerResponse, deps: GeminiApiDeps): Promise<void> {
  try {
    await answer(req, res, deps);
  } catch (err) {
    req.resume();
    if (res.headersSent) res.end();
    else if (err instanceof GatewayError) sendGoogleError(res, err.status, err.message);
    else {
      log.warn({ err: errMsg(err) }, 'gateway: a Gemini call from agy failed');
      sendGoogleError(res, 502, 'metro gateway: Google could not be reached for this call. Try again.');
    }
  }
}
