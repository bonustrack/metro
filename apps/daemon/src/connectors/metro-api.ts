import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { signAgentRequest } from '@metro-labs/http/agent-signature';
import { filled } from '@metro-labs/http/user-token';
import type { AgentKey } from './agent-key.js';

const TIMEOUT_MS = 15_000;
const ANSWER_MAX = 64 * 1024;

export type AgentFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface MetroApi {
  base: string;
  fetch: AgentFetch;
  now: () => number;
}

export const METRO_API: MetroApi = {
  base: filled(process.env.METRO_API_URL) ?? 'https://api.metro.box',
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
};

const tooLarge = (): ApiError => new ApiError('api.metro.box sent an answer too large for Metro.', 503);
const unreachable = (): ApiError => new ApiError('Metro could not reach api.metro.box. Try again.', 503);

async function answerOf(response: Response, max: number): Promise<unknown> {
  if (Number(response.headers.get('content-length') ?? '0') > max) throw tooLarge();
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > max) {
      await reader.cancel();
      throw tooLarge();
    }
    parts.push(part.value);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

export class MetroApiRefusal extends ApiError {
  constructor(message: string, readonly upstreamStatus: number, readonly code: string | null) {
    super(message, upstreamStatus >= 500 ? 503 : 400);
  }
}

export const agentKeyMissing = (err: unknown): boolean => err instanceof MetroApiRefusal && err.upstreamStatus === 401 && err.code === 'agent_key_missing';

export function enrolledKey(deps: { key: () => AgentKey | null; owner: () => string | null }, label: string): AgentKey | null {
  try {
    const key = deps.key();
    const owner = deps.owner();
    return key !== null && owner !== null && key.enrollment?.organization === owner ? key : null;
  } catch (err) {
    log.warn({ err: errMsg(err) }, `${label}: the agent key could not be read`);
    return null;
  }
}

function refusal(status: number, value: unknown): ApiError {
  const said = isRecord(value) && typeof value.error === 'string' && value.error.length <= 300 ? value.error : `api.metro.box answered ${String(status)}`;
  const code = isRecord(value) && typeof value.code === 'string' ? value.code : null;
  return new MetroApiRefusal(said, status, code);
}

interface AgentCallOptions {
  answerMax?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function signedCall(api: MetroApi, key: AgentKey, path: string, body: Record<string, unknown> | undefined): { url: URL; method: string; text: string; authorization: string } {
  const url = new URL(path, api.base);
  const method = body === undefined ? 'GET' : 'POST';
  const text = body === undefined ? '' : JSON.stringify(body);
  const authorization = signAgentRequest({ method, host: url.host, path: `${url.pathname}${url.search}`, body: Buffer.from(text, 'utf8') }, key.signing, key.keyId, api.now());
  return { url, method, text, authorization };
}

export async function agentCall(api: MetroApi, key: AgentKey, path: string, body?: Record<string, unknown>, options: AgentCallOptions = {}): Promise<Record<string, unknown>> {
  const { url, method, text, authorization } = signedCall(api, key, path, body);
  let response: Response;
  try {
    response = await api.fetch(url.toString(), {
      method,
      headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: text }),
      redirect: 'error',
      signal: AbortSignal.any([AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS), ...(options.signal === undefined ? [] : [options.signal])]),
    });
  } catch {
    throw unreachable();
  }
  const value = await answerOf(response, options.answerMax ?? ANSWER_MAX).catch((err: unknown) => {
    throw err instanceof ApiError ? err : unreachable();
  });
  if (!response.ok) throw refusal(response.status, value);
  if (!isRecord(value)) throw new ApiError('api.metro.box sent an answer Metro cannot read.', 503);
  return value;
}
