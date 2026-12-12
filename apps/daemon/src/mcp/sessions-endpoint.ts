import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { sessionIdOf } from '@metro-labs/core/session-paths';
import { readBodyBytes } from '@metro-labs/http/api-http';
import type { Staged } from '../sessions/stage.js';
import { authenticate } from './request-identity.js';

export const SESSIONS_STAGE = '/mcp/sessions/stage';
const BODY_MAX = 4 * 1024;

export interface SessionsEndpointDeps {
  main: () => Promise<Staged>;
  session: (id: string) => Promise<Staged>;
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
}

function asked(bytes: Buffer): { main: true } | { session: string } | null {
  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  if (!isRecord(body)) return null;
  if (body.main === true) return { main: true };
  const session = sessionIdOf(body.session);
  return session === null ? null : { session };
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
    json(res, 400, { error: 'send {"main": true} or {"session": "<session id>"}' });
    return;
  }
  json(res, 200, 'main' in want ? await deps.main() : await deps.session(want.session));
}

export function handleSessionsEndpoint(req: IncomingMessage, res: ServerResponse, deps: SessionsEndpointDeps): boolean {
  if ((req.url ?? '').split('?')[0] !== SESSIONS_STAGE) return false;
  serve(req, res, deps).catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'sessions: a session could not be fetched from Metro before it runs');
    if (!res.headersSent) json(res, 503, { error: 'Metro could not fetch this session right now.' });
  });
  return true;
}
