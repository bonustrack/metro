import type { IncomingMessage, OutgoingHttpHeader, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { StreamErrors, type FailureSite } from './failures.js';
import { UsageScanner } from './usage.js';

export class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly kind: string,
    message: string,
  ) {
    super(message);
  }
}

const BODY_MAX = 64 * 1024 * 1024;
const DRAIN_FACTOR = 2;
const PING_MS = 25_000;
const PING_FRAME = 'event: ping\ndata: {"type":"ping"}\n\n';
const IDLE_MS = 300_000;
const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'proxy-authorization',
  'te',
  'trailer',
  'upgrade',
  'accept-encoding',
  'x-metro-key',
]);
const RESPONSE_DROP = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive']);

export class SubscriptionRefused extends GatewayError {
  constructor(label: string) {
    super(403, 'permission_error', `Anthropic refused the Claude subscription ${label}: sign in again on the Gateway page`);
  }
}

export function sendError(res: ServerResponse, status: number, kind: string, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: { type: kind, message } }));
}

export const errorFrame = (kind: string, message: string): string => `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: kind, message } })}\n\n`;

export const providerStatus = (status: number): number => (status === 401 ? 403 : status);

const idleMs = (): number => Number(process.env.METRO_GATEWAY_IDLE_MS) || IDLE_MS;

const idleMessage = (ms: number): string => `metro gateway: the provider sent nothing for ${String(Math.round(ms / 1000))}s; giving up on this request`;

export interface Watch {
  signal: AbortSignal;
  ms: number;
  touch: () => void;
  idle: () => boolean;
  stop: () => void;
}

export function watchUpstream(res: ServerResponse, ms = idleMs()): Watch {
  const control = new AbortController();
  let expired = false;
  let timer: NodeJS.Timeout | null = null;
  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const arm = (): void => {
    stop();
    timer = setTimeout(() => {
      expired = true;
      control.abort();
    }, ms);
    timer.unref();
  };
  res.on('close', () => {
    stop();
    if (!res.writableEnded) control.abort();
  });
  arm();
  return { signal: control.signal, ms, touch: arm, idle: () => expired, stop };
}

export async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  let over = false;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > BODY_MAX) {
      over = true;
      if (total > BODY_MAX * DRAIN_FACTOR) break;
      continue;
    }
    chunks.push(buf);
  }
  if (over) throw new GatewayError(413, 'invalid_request_error', 'request too large');
  return Buffer.concat(chunks);
}

export function parseJson(raw: Buffer): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new GatewayError(400, 'invalid_request_error', 'body must be JSON');
  }
  if (!isRecord(parsed)) throw new GatewayError(400, 'invalid_request_error', 'body must be a JSON object');
  return parsed;
}

export function forwardedHeaders(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(name) || value === undefined) continue;
    out[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

export function anthropicHeaders(req: IncomingMessage, apiKey: string): Record<string, string> {
  const headers = forwardedHeaders(req);
  delete headers.authorization;
  const betas = (headers['anthropic-beta'] ?? '')
    .split(',')
    .map((beta) => beta.trim())
    .filter((beta) => beta !== '' && !beta.includes('oauth'));
  if (betas.length > 0) headers['anthropic-beta'] = betas.join(',');
  else delete headers['anthropic-beta'];
  headers['x-api-key'] = apiKey;
  return headers;
}

export const OAUTH_BETA = 'oauth-2025-04-20';

export function loginHeaders(req: IncomingMessage, token: string): Record<string, string> {
  const headers = forwardedHeaders(req);
  delete headers['x-api-key'];
  headers.authorization = `Bearer ${token}`;
  return addBeta(headers, OAUTH_BETA);
}

export function addBeta(headers: Record<string, string>, beta: string): Record<string, string> {
  const listed = (headers['anthropic-beta'] ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '');
  if (listed.includes(beta)) return headers;
  return { ...headers, 'anthropic-beta': [...listed, beta].join(',') };
}

interface Tally {
  feed: (text: string) => void;
  done: () => void;
}

interface PipeOptions {
  keepalive?: boolean;
  ownCredential?: boolean;
  scanner?: Tally;
  site?: FailureSite;
  verbatim?: boolean;
}

function openResponse(upstream: Response, res: ServerResponse, opts: PipeOptions): boolean {
  const headers: Record<string, string> = {};
  upstream.headers.forEach((value, name) => {
    if (!RESPONSE_DROP.has(name)) headers[name] = value;
  });
  res.writeHead(opts.ownCredential === true ? providerStatus(upstream.status) : upstream.status, headers);
  return (upstream.headers.get('content-type') ?? '').startsWith('text/event-stream');
}

type Tap = (chunk: Uint8Array) => void;

interface Tapped {
  tap: Tap | null;
  errors: StreamErrors | null;
}

function tapOf(opts: PipeOptions, streaming: boolean): Tapped {
  const scanner = opts.scanner;
  const errors = streaming && opts.site !== undefined ? new StreamErrors(opts.site) : null;
  if (scanner === undefined && errors === null) return { tap: null, errors };
  const decoder = new TextDecoder();
  const tap: Tap = (chunk) => {
    const text = decoder.decode(chunk, { stream: true });
    scanner?.feed(text);
    errors?.feed(text);
  };
  return { tap, errors };
}

const CUT_MESSAGE = 'metro gateway: the provider ended its stream before the answer was complete; try again';

function closeCut(res: ServerResponse, errors: StreamErrors | null): void {
  if (errors === null || errors.settled || res.writableEnded) return;
  errors.cut();
  res.write(errorFrame('api_error', CUT_MESSAGE));
}

async function pump(body: ReadableStream<Uint8Array>, res: ServerResponse, watch: Watch, tap: Tap | null): Promise<void> {
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    watch.touch();
    tap?.(value);
    res.write(value);
  }
}

function writeIdle(res: ServerResponse, watch: Watch, streaming: boolean, opts: PipeOptions): void {
  if (streaming && opts.verbatim !== true) res.write(errorFrame('api_error', idleMessage(watch.ms)));
}

export async function pipeResponse(upstream: Response, res: ServerResponse, watch: Watch, opts: PipeOptions = {}): Promise<void> {
  const streaming = openResponse(upstream, res, opts);
  const body = upstream.body;
  if (body === null) {
    res.end();
    return;
  }
  const ping = opts.keepalive === true && streaming ? setInterval(() => res.write(PING_FRAME), PING_MS) : null;
  const { tap, errors } = tapOf(opts, streaming);
  try {
    await pump(body, res, watch, tap);
    closeCut(res, errors);
  } catch (err) {
    if (!watch.idle()) {
      closeCut(res, errors);
      throw err;
    }
    writeIdle(res, watch, streaming, opts);
  } finally {
    if (ping !== null) clearInterval(ping);
    watch.stop();
    res.end();
    opts.scanner?.done();
  }
}

interface Relayed {
  push: (chunk: Uint8Array, emit: (frames: string) => void) => void;
  close: () => string;
  idle: (message: string) => string;
}

export async function relayFrames(upstream: Response, res: ServerResponse, watch: Watch, relayed: Relayed): Promise<void> {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  const body = upstream.body;
  if (body === null) {
    res.end(relayed.close());
    return;
  }
  const ping = setInterval(() => res.write(PING_FRAME), PING_MS);
  const scanner = new UsageScanner();
  const emit = (frames: string): void => {
    if (frames === '') return;
    scanner.feed(frames);
    res.write(frames);
  };
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      watch.touch();
      relayed.push(value, emit);
    }
    emit(relayed.close());
  } catch (err) {
    if (!watch.idle()) throw err;
    res.write(relayed.idle(idleMessage(watch.ms)));
  } finally {
    clearInterval(ping);
    watch.stop();
    res.end();
    scanner.done();
  }
}

export function upstreamMessage(text: string, fallback: string): string {
  if (text === '') return fallback;
  try {
    const parsed = JSON.parse(text) as { message?: unknown; Message?: unknown; error?: { message?: unknown } };
    const message = parsed.message ?? parsed.Message ?? parsed.error?.message;
    return typeof message === 'string' && message !== '' ? message : text;
  } catch {
    return text;
  }
}

export const LIMIT_STATUSES: ReadonlySet<number> = new Set([402, 429]);

export interface Refusal {
  status: number;
  headers: Headers;
}

export interface Held {
  res: ServerResponse;
  refusal: () => Refusal | null;
}

function headersOf(raw: OutgoingHttpHeaders | OutgoingHttpHeader[] | undefined): Headers {
  const out = new Headers();
  if (raw === undefined || Array.isArray(raw)) return out;
  for (const [name, value] of Object.entries(raw)) if (value !== undefined) out.set(name, Array.isArray(value) ? value.join(', ') : String(value));
  return out;
}

export function holdLimitRefusal(res: ServerResponse): Held {
  let refusal: Refusal | null = null;
  const swallow = (): boolean => true;
  const held: ServerResponse = new Proxy(res, {
    get(target, prop) {
      if (prop === 'writeHead')
        return (status: number, headers?: OutgoingHttpHeaders | OutgoingHttpHeader[]): ServerResponse => {
          if (!LIMIT_STATUSES.has(status)) return target.writeHead(status, headers);
          refusal = { status, headers: headersOf(headers) };
          return held;
        };
      if (refusal !== null && (prop === 'write' || prop === 'end')) return swallow;
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { res: held, refusal: () => refusal };
}
