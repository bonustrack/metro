import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { sessionIdOf, sessionPath } from '@metro-labs/core/session-paths';
import type { Need } from '../sessions/backfill.js';
import { readBodyBytes } from '@metro-labs/http/api-http';
import type { Staged } from '../sessions/stage.js';
import { authenticate } from './request-identity.js';

export const SESSIONS_STAGE = '/mcp/sessions/stage';
const BODY_MAX = 4 * 1024;

export interface SessionsEndpointDeps {
  main: () => Promise<Staged>;
  session: (id: string) => Promise<Staged>;
  need: (id: string, need: Need) => Promise<boolean>;
}

type Ask = { main: true } | { session: string } | { session: string; need: Need };

const WORKER_RE = /^[A-Za-z0-9_-]{1,64}$/;

function needOf(body: Record<string, unknown>, session: string): Need | null | undefined {
  if (body.workers === true) return { workers: true };
  if (typeof body.worker === 'string') return WORKER_RE.test(body.worker) ? { worker: body.worker } : { workers: true };
  if (body.path === undefined) return undefined;
  const at = sessionPath(body.path);
  return at !== null && at.session === session && at.kind !== 'top' ? { path: at.path } : null;
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
}

function asked(bytes: Buffer): Ask | null {
  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  if (!isRecord(body)) return null;
  if (body.main === true) return { main: true };
  const session = sessionIdOf(body.session);
  if (session === null) return null;
  const need = needOf(body, session);
  if (need === null) return null;
  return need === undefined ? { session } : { session, need };
}

async function answerOf(deps: SessionsEndpointDeps, want: Ask): Promise<unknown> {
  if ('main' in want) return deps.main();
  if ('need' in want) return { ready: await deps.need(want.session, want.need) };
  return deps.session(want.session);
}

async function serve(req: IncomingMessage, res: ServerResponse, deps: SessionsEndpointDeps): Promise<void> {
  if (authenticate(req) === null) {
    res.writeHead(401).end('unauthorized');
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' }).end();
    return;
  }
  const want = asked(await readBodyBytes(req, BODY_MAX));
  if (want === null) {
    json(res, 400, { error: 'send {"main": true}, {"session": "<session id>"}, or that with "workers": true, "worker": "<agent id or name>" or "path": "<a file of that session>"' });
    return;
  }
  json(res, 200, await answerOf(deps, want));
}

export function handleSessionsEndpoint(req: IncomingMessage, res: ServerResponse, deps: SessionsEndpointDeps): boolean {
  if ((req.url ?? '').split('?')[0] !== SESSIONS_STAGE) return false;
  serve(req, res, deps).catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'sessions: a session could not be fetched from Metro before it runs');
    if (!res.headersSent) json(res, 503, { error: 'Metro could not fetch this session right now.' });
  });
  return true;
}
