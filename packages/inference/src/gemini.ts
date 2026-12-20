import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { clientHeaders, generateBases, machineSessionId, methodUrl, type Bases } from '@metro-labs/http/antigravity';
import { currentAttempt } from './attempts.js';
import { ToolNames } from './codex-translate.js';
import { noteFailure, type FailureSite } from './failures.js';
import { GatewayError, providerStatus, sendError, upstreamMessage, type Watch } from './forward.js';
import { GeminiStreamTranslator } from './gemini-stream.js';
import { thinkingLevel, toGeminiRequest } from './gemini-translate.js';
import { GEMINI_SIGN_IN, type Connection, type GeminiAccess } from './model-config.js';
import { answerWhole, errorKind, relayTranslated, sessionHeader } from './subscription.js';

const RENEW_FAILED = "Google refused the Gemini sign-in and Metro could not renew it: sign in again on the organization's Gateway page.";
const NAMES_THINKING = /thinking|thought/i;

export interface GeminiDeps {
  base?: Bases;
  fetchImpl?: typeof fetch;
  refresh: (conn: Connection) => Promise<Connection | null>;
}

interface Call {
  body: Record<string, unknown>;
  model: string;
  sessionId: string;
  level: string | null;
  watch: Watch;
  deps: GeminiDeps;
  names: ToolNames;
}

export const geminiHeaders = (access: GeminiAccess, stream: boolean): Record<string, string> => ({
  authorization: `Bearer ${access.accessToken}`,
  'content-type': 'application/json',
  ...clientHeaders(),
  'x-machine-session-id': machineSessionId(access.project),
  ...(stream ? { accept: 'text/event-stream' } : {}),
});

function sendTo(base: string, call: Call, access: GeminiAccess): Promise<Response> {
  const stream = call.body.stream === true;
  const request = toGeminiRequest(call.body, { model: call.model, project: access.project, sessionId: call.sessionId, names: call.names, level: call.level });
  return (call.deps.fetchImpl ?? fetch)(methodUrl(base, stream ? 'streamGenerateContent?alt=sse' : 'generateContent'), {
    method: 'POST',
    headers: geminiHeaders(access, stream),
    body: JSON.stringify(request),
    signal: call.watch.signal,
    redirect: 'manual',
  });
}

const triesNext = (status: number): boolean => status >= 500 || status === 429;

async function send(call: Call, access: GeminiAccess): Promise<Response> {
  const bases = generateBases(call.deps.base);
  let last: Response | null = null;
  for (const base of bases) {
    await last?.body?.cancel();
    try {
      last = await sendTo(base, call, access);
    } catch (err) {
      if (base === bases.at(-1) || call.watch.signal.aborted) throw err;
      continue;
    }
    if (!triesNext(last.status)) return last;
  }
  if (last === null) throw new GatewayError(502, 'api_error', 'no Code Assist endpoint to call');
  return last;
}

async function reach(call: Call, conn: Connection): Promise<Response> {
  if (conn.gemini === null) throw new GatewayError(400, 'invalid_request_error', GEMINI_SIGN_IN);
  currentAttempt()?.effortSent(call.level);
  const upstream = await send(call, conn.gemini);
  if (upstream.status !== 401) return upstream;
  await upstream.body?.cancel();
  const fresh = await call.deps.refresh(conn);
  if (fresh?.gemini === null || fresh?.gemini === undefined) throw new GatewayError(403, 'permission_error', RENEW_FAILED);
  return send(call, fresh.gemini);
}

function detailText(detail: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof detail.reason === 'string') out.push(detail.reason);
  if (isRecord(detail.metadata)) out.push(...Object.entries(detail.metadata).map(([k, v]) => `${k}=${String(v)}`));
  if (typeof detail.retryDelay === 'string') out.push(`retry after ${detail.retryDelay}`);
  if (Array.isArray(detail.violations)) out.push(...detail.violations.filter(isRecord).map((v) => [v.subject, v.description].filter((x) => typeof x === 'string').join(': ')));
  return out.filter((x) => x !== '');
}

interface Refusal {
  code: string;
  message: string;
  reason?: string;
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

function reasonOf(details: readonly Record<string, unknown>[]): { reason?: string } {
  const codes = details.flatMap(codesOf);
  return codes.length === 0 ? {} : { reason: codes.join('; ') };
}

function refusalOf(text: string, status: number): Refusal {
  const message = upstreamMessage(text, `Gemini answered ${String(status)}`);
  let error: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && isRecord(parsed.error)) error = parsed.error;
  } catch {
    return { code: '', message };
  }
  const details = Array.isArray(error.details) ? error.details.filter(isRecord) : [];
  const notes = details.flatMap(detailText);
  return { code: typeof error.status === 'string' ? error.status : '', message: notes.length === 0 ? message : `${message} (${notes.join('; ')})`, ...reasonOf(details) };
}

function refuse(res: ServerResponse, site: FailureSite, status: number, text: string): void {
  const refusal = refusalOf(text, status);
  noteFailure(site, { ...refusal, status }, 'gateway: Gemini refused the request');
  sendError(res, providerStatus(status), errorKind(status), refusal.message);
}

function parseData(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function reachedWithLevel(call: Call, conn: Connection, site: FailureSite): Promise<Response> {
  const upstream = await reach(call, conn);
  if (upstream.status !== 400 || call.level === null) return upstream;
  const text = await upstream.text();
  if (!NAMES_THINKING.test(text)) return new Response(text, { status: 400, headers: upstream.headers });
  log.warn(site, 'gateway: Gemini refused the thinking level, so the request was sent again without it');
  return reach({ ...call, level: null }, conn);
}

interface GeminiAsk {
  body: Record<string, unknown>;
  model: string;
}

export async function geminiMessages(req: IncomingMessage, res: ServerResponse, ask: GeminiAsk, conn: Connection, deps: GeminiDeps, watch: Watch): Promise<void> {
  const { body, model } = ask;
  const call: Call = { body, model, sessionId: sessionHeader(req) || randomUUID(), level: thinkingLevel(body), watch, deps, names: new ToolNames() };
  const site: FailureSite = { connection: conn.label, model };
  const upstream = await reachedWithLevel(call, conn, site);
  if (!upstream.ok) {
    refuse(res, site, upstream.status, await upstream.text());
    return;
  }
  const translator = new GeminiStreamTranslator(
    model,
    (name) => call.names.restore(name),
    (failure) => {
      noteFailure(site, failure, 'gateway: Gemini did not complete the response');
    },
  );
  if (body.stream === true) {
    await relayTranslated(upstream, res, watch, translator, (raw) => {
      const data = parseData(raw.data);
      return data === null ? '' : translator.push(data);
    });
    return;
  }
  const data = parseData(await upstream.text());
  answerWhole(res, (data === null ? '' : translator.push(data)) + translator.close());
}
