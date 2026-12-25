import { daemonBase, refuseNoServer } from '../auth/daemon.js';
import { fetchNoRedirect } from '../platform.js';
import { toolGroupsOf, type GroupedTool } from './policy.js';
import { accessToken, refreshAccount } from './auth.js';
import { groupAccounts, type AccountGroup } from './accounts.js';

import { isRecord, strings as toStationList } from '../read.js';

export class AuthError extends Error {
  constructor(
    message: string,
    readonly refused = false,
  ) {
    super(message);
  }
}

export class ForbiddenError extends Error {}

export class StoppedError extends Error {}

export class NotFoundError extends Error {}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface AgentSummary {
  id: string;
  name: string;
}

export interface StationsView {
  agent: AgentSummary | undefined;
  groups: AccountGroup[];
  attachable: string[];
  unavailable: string[];
  reportsStatus: string[];
  pairAgain: string[];
  forwardsUpdates: string[];
  capabilities: Record<string, string[]>;
  tools: Record<string, GroupedTool[]>;
}

export const JSON_HEADERS: Readonly<Record<string, string>> = { 'content-type': 'application/json' };

export const json = (body: unknown): { headers: Record<string, string>; body: string } => ({ headers: { ...JSON_HEADERS }, body: JSON.stringify(body) });

export const agentsUrl = (): string => `${daemonBase()}/api/agents`;
const sessionUrl = (): string => `${daemonBase()}/api/session`;

function errorText(body: unknown, status: number): string {
  if (isRecord(body) && typeof body.error === 'string') return body.error;
  return `Metro returned ${status}.`;
}

export interface CallInit {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  base?: string;
  path?: string;
  headers?: Record<string, string>;
  body?: string | Blob | ArrayBuffer;
  checkAccount?: () => void;
  signal?: AbortSignal;
  redirect?: RequestRedirect;
  retryOnUnauthorized?: boolean;
}

async function sendBearer(url: string, init: CallInit, token: string): Promise<Response> {
  refuseNoServer(url);
  init.checkAccount?.();
  try {
    const send = init.redirect === 'error' ? fetchNoRedirect : fetch;
    return await send(url, { method: init.method, headers: { authorization: `Bearer ${token}`, ...init.headers }, body: init.body, signal: init.signal, redirect: init.redirect });
  } catch {
    throw new Error('Failed to reach Metro.');
  }
}

export function answerError(status: number, body: unknown): Error {
  if (status === 401) return new AuthError('not authorized', true);
  if (status === 403) return new ForbiddenError(errorText(body, status));
  if (status === 503 && isRecord(body) && body.stopped === true) return new StoppedError(errorText(body, status));
  if (status === 404) return new NotFoundError(errorText(body, status));
  return new HttpError(errorText(body, status), status);
}

const failure = (res: Response, body: unknown): Error | null => (res.ok ? null : answerError(res.status, body));

export function statusError(status: number): Error {
  const text = `Metro returned ${String(status)}.`;
  if (status === 401) return new AuthError('not authorized', true);
  if (status === 403) return new ForbiddenError(text);
  return status === 404 ? new NotFoundError(text) : new HttpError(text, status);
}

async function answered(init: CallInit): Promise<Response> {
  const url = `${init.base ?? agentsUrl()}${init.path ?? ''}`;
  init.checkAccount?.();
  const token = await accessToken();
  if (token === null) throw new AuthError('not signed in');
  const res = await sendBearer(url, init, token);
  if (res.status !== 401 || init.retryOnUnauthorized === false) return res;
  init.checkAccount?.();
  const again = await refreshAccount();
  if (again === null) throw new AuthError('not signed in');
  return sendBearer(url, init, again.accessToken);
}

export async function call(init: CallInit): Promise<unknown> {
  const res = await answered(init);
  const body: unknown = await res.json().catch(() => null);
  init.checkAccount?.();
  const failed = failure(res, body);
  if (failed !== null) throw failed;
  return body;
}

export async function orNull<T>(ask: () => Promise<unknown>, read: (body: unknown) => T): Promise<T | null> {
  try {
    return read(await ask());
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export async function callOpen(init: Pick<CallInit, 'method' | 'base' | 'path' | 'signal'>): Promise<unknown> {
  const res = await fetch(`${init.base ?? agentsUrl()}${init.path ?? ''}`, { method: init.method, signal: init.signal }).catch(() => {
    throw new Error('Failed to reach Metro.');
  });
  const body: unknown = await res.json().catch(() => null);
  const failed = failure(res, body);
  if (failed !== null) throw failed;
  return body;
}

export async function callBearer(init: CallInit, token: string): Promise<unknown> {
  const res = await sendBearer(`${init.base ?? agentsUrl()}${init.path ?? ''}`, { ...init, redirect: 'error' }, token);
  const body: unknown = await res.json().catch(() => null);
  init.checkAccount?.();
  const failed = failure(res, body);
  if (failed !== null) throw failed;
  return body;
}

export async function callRaw(init: CallInit): Promise<Response> {
  const res = await answered(init);
  if (res.ok) return res;
  const failed = failure(res, await res.json().catch(() => null));
  throw failed ?? new Error(`Metro returned ${String(res.status)}.`);
}

function toAgent(value: unknown): AgentSummary | undefined {
  const first: unknown = Array.isArray(value) ? value[0] : undefined;
  if (!isRecord(first)) return undefined;
  return {
    id: typeof first.id === 'string' ? first.id : '',
    name: typeof first.name === 'string' ? first.name : '',
  };
}

function toCapabilities(value: unknown): Record<string, string[]> {
  if (!isRecord(value)) return {};
  const out: Record<string, string[]> = {};
  for (const [station, verbs] of Object.entries(value))
    out[station] = toStationList(verbs);
  return out;
}

export async function fetchSession(): Promise<string> {
  const body = await call({ base: sessionUrl(), method: 'GET' });
  if (!isRecord(body) || typeof body.subject !== 'string')
    throw new Error('Metro returned an unexpected response.');
  return body.subject;
}

export async function fetchStations(base: string = daemonBase()): Promise<StationsView> {
  const body = await call({
    method: 'GET',
    base: `${base}/api/agents`,
    path: '?accounts=1',
  });
  if (!isRecord(body)) throw new Error('Metro returned an unexpected response.');
  return {
    agent: toAgent(body.agents),
    groups: groupAccounts(body.accounts),
    attachable: toStationList(body.attachable),
    unavailable: toStationList(body.unavailable),
    reportsStatus: toStationList(body.reportsStatus),
    pairAgain: toStationList(body.pairAgain),
    forwardsUpdates: toStationList(body.forwardsUpdates),
    capabilities: toCapabilities(body.capabilities),
    tools: toolGroupsOf(body.tools),
  };
}

