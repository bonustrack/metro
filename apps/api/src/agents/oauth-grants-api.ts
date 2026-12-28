import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import type { Session, KeySource } from '@metro-labs/http/user-token';
import type { Database } from '@metro-labs/connectors/db/database';
import { membershipOf } from '@metro-labs/connectors/db/member-tokens';
import { approveGrant, denyGrant, GRANT_SCOPES, pendingGrant, type GrantScope, type OauthGrantRow } from '@metro-labs/connectors/db/oauth-grants';
import { callerOf } from '../server-route.js';

const ROUTE = /^\/api\/oauth\/grants\/([^/]+)\/?$/;

export interface OauthGrantsDeps {
  keys: KeySource;
  db: () => Database;
  now: () => number;
}

interface GrantView {
  id: string;
  client: string;
  returnTo: string;
  expiresAt: number;
  requested: string[] | null;
}

const gone = (): ApiError => new ApiError('This sign-in request is no longer open. Start again from the app.', 404);

function returnToOf(uri: string): string {
  try {
    const url = new URL(uri);
    return url.host === '' ? url.protocol.replace(/:$/, '') : url.host;
  } catch {
    return '';
  }
}

const APP_SCOPES: readonly GrantScope[] = [...GRANT_SCOPES, 'gateway'];

const SCOPES_HELP = `scopes must be a list of ${GRANT_SCOPES.join(' and ')}, or only gateway when the app asked for it.`;

function scopesOf(body: unknown): GrantScope[] {
  const raw = isRecord(body) ? body.scopes : undefined;
  if (raw === undefined) return ['connectors'];
  if (!Array.isArray(raw) || raw.some((value) => !APP_SCOPES.some((scope) => scope === value))) throw new ApiError(SCOPES_HELP, 400);
  return APP_SCOPES.filter((scope) => raw.includes(scope));
}

const grantView = (row: OauthGrantRow): GrantView => ({ id: row.id, client: row.clientName, returnTo: returnToOf(row.redirectUri), expiresAt: row.expiresAt, requested: row.requested });

async function readGrant(deps: OauthGrantsDeps, session: Session, id: string): Promise<{ grant: GrantView; admin: boolean }> {
  const row = await pendingGrant(deps.db(), id, deps.now());
  if (row === null) throw gone();
  return { grant: grantView(row), admin: session.role === 'admin' };
}

async function allowForSelf(deps: OauthGrantsDeps, session: Session, owner: string, id: string, body: unknown): Promise<{ redirect: string }> {
  const scopes = scopesOf(body);
  const db = deps.db();
  const seat = await membershipOf(db, owner, session.userId);
  if (seat === null) throw new ApiError('You are no longer a member of this organization.', 403);
  const redirect = await approveGrant(db, { id, owner, membership: seat.id, by: session.userId, now: deps.now(), scopes });
  log.info({ owner, membership: seat.id, grant: id, by: session.userId, scopes }, 'oauth: an app sign-in was approved for the person themselves');
  return { redirect };
}

async function declineGrant(deps: OauthGrantsDeps, session: Session, owner: string, id: string): Promise<{ redirect: string }> {
  const db = deps.db();
  const seat = await membershipOf(db, owner, session.userId);
  const redirect = await denyGrant(db, { id, owner, membership: seat?.id ?? null, now: deps.now() });
  log.info({ owner, grant: id, by: session.userId }, 'oauth: an app sign-in was declined');
  return { redirect };
}

async function answerGrant(deps: OauthGrantsDeps, session: Session, owner: string, id: string, body: unknown): Promise<{ redirect: string }> {
  const decision = isRecord(body) ? body.decision : undefined;
  if (decision === 'deny') return declineGrant(deps, session, owner, id);
  if (decision !== 'allow') throw new ApiError('decision must be allow or deny', 400);
  if (isRecord(body) && body.self === true) return allowForSelf(deps, session, owner, id, body);
  if (session.role !== 'admin') throw new ApiError('Only an admin of the organization can connect an app to an agent.', 403);
  const agent = parseId(isRecord(body) && typeof body.agent === 'string' ? body.agent : '');
  if (agent === null) throw new ApiError('Choose the agent the app will use.', 400);
  const scopes = scopesOf(body);
  const redirect = await approveGrant(deps.db(), { id, owner, agent, by: session.userId, now: deps.now(), scopes });
  log.info({ owner, agent, grant: id, by: session.userId, scopes }, 'oauth: an app sign-in was approved');
  return { redirect };
}

async function answer(req: IncomingMessage, deps: OauthGrantsDeps, id: string): Promise<unknown> {
  const { session, owner } = await callerOf(req, deps.keys);
  if (req.method === 'GET') return readGrant(deps, session, id);
  return answerGrant(deps, session, owner, id, await readJsonBody(req));
}

export function handleOauthGrantsRequest(req: IncomingMessage, res: ServerResponse, deps: OauthGrantsDeps): boolean {
  const found = ROUTE.exec((req.url ?? '').split('?')[0] ?? '');
  if (found === null) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  const id = parseId(found[1] ?? '');
  if (id === null) {
    sendJson(req, res, 404, { error: gone().message });
    return true;
  }
  answer(req, deps, id)
    .then((body) => {
      sendJson(req, res, 200, body);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'oauth-grants');
    });
  return true;
}
