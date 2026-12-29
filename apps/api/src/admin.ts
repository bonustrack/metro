import type { IncomingMessage, ServerResponse } from 'node:http';
import { log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { bearerSession, type KeySource, type Session } from '@metro-labs/http/user-token';
import { isOperator } from './auth/operator.js';
import type { Directory } from './auth/directory.js';
import type { AgentSummary, DeletionRow } from './db/servers.js';
import { closeReport, listReports, type ReportsDeps } from './chats/report.js';
import { confirmDeletion, deletionView, type DeletionCore } from './deletion.js';
import { confirmOrganizationDeletion, organizationDeletionView } from './admin-organizations.js';
import type { OrganizationDeletionStore } from './db/organization-deletion.js';
import type { SlugStore } from './slug.js';
import type { OrganizationAvatars } from './avatar.js';
import { isUserStatus, type UserStore } from './users.js';

const PREFIX = '/api/admin';
const STATUS_RE = /^\/users\/([A-Za-z0-9_]+)\/status$/;
const DELETION_RE = /^\/servers\/([^/]+)\/deletion$/;
const ORGANIZATION_DELETION_RE = /^\/organizations\/([A-Za-z0-9_-]+)\/deletion$/;
const REPORT_RE = /^\/reports\/([A-Za-z0-9_-]{11})$/;

interface AdminDeletionDeps extends DeletionCore {
  lookup: (id: string) => Promise<DeletionRow>;
}

export interface AdminApiDeps {
  directory: Pick<Directory, 'listOrganizations' | 'organizationName'>;
  keys: KeySource;
  users: UserStore;
  slugs: SlugStore;
  orgAvatars: OrganizationAvatars;
  agents: () => Promise<AgentSummary[]>;
  deletion: AdminDeletionDeps;
  organizationDeletion: OrganizationDeletionStore;
  reports: ReportsDeps;
}

async function operator(req: IncomingMessage, deps: AdminApiDeps): Promise<Session> {
  const session = await bearerSession(req, deps.keys);
  if (session === null) throw new ApiError('unauthorized', 401);
  const me = await deps.users.find(session.userId);
  if (!isOperator(me ?? { id: session.userId })) throw new ApiError('this page is for the Metro operator', 403);
  return session;
}

async function listUsers(deps: AdminApiDeps): Promise<unknown> {
  const rows = await deps.users.list();
  return {
    users: rows.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      picture: r.avatar ?? r.picture,
      createdAt: r.createdAt,
      lastLoginAt: r.lastLoginAt,
      status: r.status,
      operator: isOperator(r),
    })),
  };
}

async function setStatus(req: IncomingMessage, deps: AdminApiDeps, session: Session, user: string): Promise<unknown> {
  const body = await readJsonBody(req);
  const status = isRecord(body) ? body.status : undefined;
  if (!isUserStatus(status)) throw new ApiError('status must be approved, waitlist or rejected', 400);
  const target = await deps.users.find(user);
  if (target === null) throw new ApiError('no such user', 404);
  if (isOperator(target)) throw new ApiError('the operator account cannot be changed', 400);
  await deps.users.setStatus(user, status);
  log.info({ by: session.userId, user, status }, 'admin: user status changed');
  return { ok: true, status };
}

async function organizations(deps: AdminApiDeps): Promise<unknown> {
  const rows = await deps.directory.listOrganizations();
  const avatars = await deps.orgAvatars.avatars(rows.map((o) => o.id));
  return { organizations: await Promise.all(rows.map(async (o) => ({ ...o, slug: await deps.slugs.ensure(o.id, o.name), avatar: avatars.get(o.id) ?? null }))) };
}

async function agentsList(deps: AdminApiDeps): Promise<unknown> {
  const rows = await deps.agents();
  const named = await deps.directory.listOrganizations();
  const orgs = new Map(named.map((o) => [o.id, o.name]));
  return { agents: rows.map((a) => ({ ...a, organizationName: orgs.get(a.owner) ?? null })) };
}

async function ownerView(deps: AdminApiDeps, row: DeletionRow): Promise<unknown> {
  const name = await deps.directory.organizationName(row.owner);
  return { ...deletionView(row), owner: row.owner, organizationName: name };
}

async function serverDeletion(req: IncomingMessage, deps: AdminApiDeps, session: Session, id: string): Promise<unknown> {
  const row = await deps.deletion.lookup(id);
  if (req.method === 'GET') return ownerView(deps, row);
  const done = await confirmDeletion(deps.deletion, row, await readJsonBody(req), session.userId);
  log.info({ by: session.userId, owner: row.owner, agent: row.id, host: row.host }, 'admin: agent removed for its organization');
  return done;
}

const LISTS = new Map<string, (deps: AdminApiDeps) => Promise<unknown>>([
  ['/users', listUsers],
  ['/organizations', organizations],
  ['/agents', agentsList],
  ['/reports', (deps) => listReports(deps.reports)],
]);

async function organizationDeletion(req: IncomingMessage, deps: AdminApiDeps, session: Session, path: string, method: string): Promise<{ body: unknown } | null> {
  const organization = ORGANIZATION_DELETION_RE.exec(path)?.[1];
  if (organization === undefined) return null;
  if (method === 'GET') return { body: await organizationDeletionView(deps.organizationDeletion, session, organization) };
  if (method === 'POST') return { body: await confirmOrganizationDeletion(req, deps.organizationDeletion, session, organization) };
  return null;
}

async function reportClosing(deps: AdminApiDeps, path: string, method: string): Promise<{ body: unknown } | null> {
  const report = REPORT_RE.exec(path)?.[1];
  return report === undefined || method !== 'DELETE' ? null : { body: await closeReport(deps.reports, report) };
}

async function byId(req: IncomingMessage, deps: AdminApiDeps, session: Session, path: string, method: string): Promise<{ body: unknown } | null> {
  const status = STATUS_RE.exec(path);
  if (status !== null && method === 'POST') return { body: await setStatus(req, deps, session, status[1] ?? '') };
  const deletion = DELETION_RE.exec(path);
  if (deletion !== null && (method === 'GET' || method === 'POST')) return { body: await serverDeletion(req, deps, session, deletion[1] ?? '') };
  return (await reportClosing(deps, path, method)) ?? organizationDeletion(req, deps, session, path, method);
}

async function answer(req: IncomingMessage, res: ServerResponse, deps: AdminApiDeps, path: string): Promise<void> {
  const session = await operator(req, deps);
  const method = req.method ?? 'GET';
  const routed = await byId(req, deps, session, path, method);
  if (routed !== null) {
    sendJson(req, res, 200, routed.body);
    return;
  }
  if (method !== 'GET') throw new ApiError('method not allowed', 405);
  const list = LISTS.get(path);
  if (list === undefined) throw new ApiError('not found', 404);
  sendJson(req, res, 200, await list(deps));
}

export function handleAdminApiRequest(req: IncomingMessage, res: ServerResponse, deps: AdminApiDeps): boolean {
  const full = req.url ?? '';
  if (!full.startsWith(`${PREFIX}/`)) return false;
  const path = (full.split('?', 1)[0] ?? '').slice(PREFIX.length).replace(/\/$/, '');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  answer(req, res, deps, path).catch((err: unknown) => {
    apiFailure(req, res, err, 'admin-api');
  });
  return true;
}
