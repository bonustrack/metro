import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody, sessionRoute } from '@metro-labs/http/api-http';
import { RUNNER_URL_FILE, runnerHostOf } from './runner-spawner.js';

const LOGIN = '/api/runner/login';
const CODE = '/api/runner/login/code';
const ASK_MS = 15_000;
const CODE_MS = 70_000;
const BODY_MAX = 16 * 1024;

export interface RunnerLoginDeps {
  key: () => string | null;
  urlFile?: string;
}

function runnerBase(deps: RunnerLoginDeps): string | null {
  try {
    const host = runnerHostOf(readFileSync(deps.urlFile ?? RUNNER_URL_FILE, 'utf8'));
    return host === null ? null : `http://${host}`;
  } catch {
    return null;
  }
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function answerOf(status: number, text: string): unknown {
  if (status === 401) throw new ApiError('the runner refused this agent\'s runner key', 503);
  if (status === 404) throw new ApiError('this agent\'s runner has no Google sign-in yet; start it again on the newest runner image', 409);
  const body = jsonOf(text);
  if (status >= 200 && status < 300 && body !== undefined) return body;
  if (status >= 200 && status < 300) throw new ApiError('the runner gave an answer Metro cannot read', 503);
  const error = bodyField(body, 'error');
  throw new ApiError(typeof error === 'string' && error !== '' ? error : `the runner answered ${String(status)}`, status);
}

async function askRunner(deps: RunnerLoginDeps, method: string, path: string, ms: number, body?: unknown): Promise<unknown> {
  const base = runnerBase(deps);
  const key = deps.key();
  if (base === null || key === null) throw new ApiError('this agent has no runner', 409);
  let status: number;
  let text: string;
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    status = res.status;
    text = await res.text();
  } catch (err) {
    log.info({ path, err: errMsg(err) }, 'runner-login: the runner could not be reached');
    throw new ApiError('the runner could not be reached', 503);
  }
  return answerOf(status, text);
}

export function handleRunnerLoginRequest(req: IncomingMessage, res: ServerResponse, deps: RunnerLoginDeps): boolean {
  return sessionRoute(req, res, { methods: { [LOGIN]: ['GET', 'POST', 'DELETE'], [CODE]: ['POST'] }, admin: true, label: 'runner-login' }, async (_session, path) => {
    if (path === CODE) return askRunner(deps, 'POST', '/login/code', CODE_MS, { code: bodyField(await readJsonBody(req, BODY_MAX), 'code') });
    return askRunner(deps, req.method ?? 'GET', '/login', ASK_MS);
  });
}
