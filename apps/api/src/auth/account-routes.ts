import type { IncomingMessage } from 'node:http';
import { log, errMsg } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody, stringOf } from '@metro-labs/http/api-http';
import type { KeySource, Session } from '@metro-labs/http/user-token';
import type { SlugStore } from '../slug.js';
import type { ServerEntry } from '../server-types.js';
import { parseAccountName } from '../users.js';
import { removeAccount } from '../db/account-deletion.js';
import { AVATAR_BODY_MAX, parseAvatar, type OrganizationAvatars } from '../avatar.js';
import { isOperator, mayCreateOrganization, stillIn } from './operator.js';
import { ORGANIZATION_NAME_RE } from './directory.js';
import { checkRefresh, endSession, guestOf, renewSession, type AccountDeps, type Tokens } from './metro-tokens.js';

export interface AuthApiDeps extends AccountDeps {
  keys: KeySource;
  slugs: SlugStore;
  orgAvatars: OrganizationAvatars;
  agentsOf?: (organization: string, user: string) => Promise<ServerEntry[]>;
  publicBase?: (req: IncomingMessage) => string;
  stateKey?: Buffer | null;
  signedOut?: (sessionId: string) => void;
}

export async function tokensPayload(t: Tokens, deps: AuthApiDeps): Promise<Record<string, unknown>> {
  const name = t.organization === null ? null : await deps.directory.organizationName(t.organization);
  const picture = (await deps.users.avatar(t.user.id)) ?? t.user.picture;
  return {
    accessToken: t.accessToken,
    refreshToken: t.refreshToken,
    organization: t.organization,
    organizationName: name,
    organizationSlug: t.organization === null ? null : await deps.slugs.ensure(t.organization, name),
    user: { ...t.user, picture },
  };
}

export async function updateAccount(req: IncomingMessage, session: Session, deps: AuthApiDeps): Promise<unknown> {
  const body = await readJsonBody(req, AVATAR_BODY_MAX);
  const hasName = isRecord(body) && 'name' in body;
  const hasAvatar = isRecord(body) && 'avatar' in body;
  if (!hasName && !hasAvatar) throw new ApiError('send a name or an avatar', 400);
  if (hasName) {
    const parsed = parseAccountName(body.name);
    await deps.directory.updateUserName(session.userId, parsed.first, parsed.last);
  }
  if (hasAvatar) await deps.users.setAvatar(session.userId, parseAvatar(body.avatar));
  log.info({ user: session.userId, name: hasName, avatar: hasAvatar }, 'auth: account changed');
  return { ok: true };
}

function checkConfirmed(body: unknown, email: string | null): void {
  const typed = stringOf(bodyField(body, 'confirm')).trim().toLowerCase();
  if (typed === (email ?? 'delete').toLowerCase()) return;
  throw new ApiError(email === null ? 'Type delete to confirm.' : 'Type the email address of this account to confirm.', 400);
}

export async function deleteAccount(req: IncomingMessage, session: Session, deps: AuthApiDeps): Promise<unknown> {
  const body = await readJsonBody(req);
  if (deps.db === undefined) throw new ApiError('Metro accounts are not set up on this server', 503);
  const me = await deps.users.find(session.userId);
  if (me === null) throw new ApiError('this account is already deleted', 404);
  if (isOperator(me)) throw new ApiError('The operator of Metro cannot delete this account here.', 403);
  checkConfirmed(body, me.email);
  const removed = await removeAccount(deps.db(), me.id, (deps.now ?? Date.now)());
  if (removed === null) throw new ApiError('this account is already deleted', 404);
  log.info({ user: me.id, chats: removed.chats, organizations: removed.organizations }, 'auth: account deleted');
  for (const id of new Set([session.sessionId, ...removed.sessions])) deps.signedOut?.(id);
  return { deleted: true };
}

export async function refresh(req: IncomingMessage, deps: AuthApiDeps): Promise<unknown> {
  const body = await readJsonBody(req);
  const refreshToken = stringOf(bodyField(body, 'refreshToken'));
  const organization = stringOf(bodyField(body, 'organization'));
  if (refreshToken === '') throw new ApiError('refreshToken is required', 400);
  const fresh = await renewSession(deps, { refreshToken, ...(organization === '' ? {} : { organization }) });
  if (!(await stillIn(deps.users, { ...fresh, guest: guestOf(deps, fresh.user.id) }))) throw new ApiError('this account is not on Metro any more', 401);
  return tokensPayload(fresh, deps);
}

export async function logout(session: Session, deps: AuthApiDeps): Promise<unknown> {
  if (await endSession(deps, session.sessionId)) log.info({ user: session.userId }, 'auth: signed out');
  deps.signedOut?.(session.sessionId);
  return { ok: true };
}

const refreshOf = (body: unknown): string => {
  const refreshToken = isRecord(body) && typeof body.refreshToken === 'string' ? body.refreshToken : '';
  if (refreshToken === '') throw new ApiError('refreshToken is required', 400);
  return refreshToken;
};

export async function switchOrg(req: IncomingMessage, session: Session, deps: AuthApiDeps): Promise<unknown> {
  const body = await readJsonBody(req);
  const organization = isRecord(body) && typeof body.organization === 'string' ? body.organization : '';
  const refreshToken = refreshOf(body);
  const mine = await deps.directory.userOrganizations(session.userId);
  if (!mine.some((o) => o.id === organization)) throw new ApiError('you are not a member of that organization', 404);
  try {
    const remember = !(isRecord(body) && body.remember === false);
    const payload = await tokensPayload(await renewSession(deps, { refreshToken, organization, expectUser: session.userId, remember }), deps);
    log.info({ user: session.userId, organization }, 'auth: switched organization');
    return payload;
  } catch (err) {
    log.warn({ user: session.userId, organization, err: errMsg(err) }, 'auth: the organization switch failed');
    throw err;
  }
}

async function agentsPayload(deps: AuthApiDeps, organization: string, user: string): Promise<{ agents?: Record<string, unknown>[] }> {
  if (deps.agentsOf === undefined) return {};
  const rows = await deps.agentsOf(organization, user);
  return { agents: rows.map((a) => ({ id: a.id, host: a.host, name: a.name, slug: a.slug, avatar: a.avatar })) };
}

export async function organizationsOf(deps: AuthApiDeps, session: Session): Promise<unknown> {
  const mine = await deps.directory.userOrganizations(session.userId);
  const avatars = await deps.orgAvatars.avatars(mine.map((o) => o.id));
  return { organizations: await Promise.all(mine.map(async (o) => ({ ...o, slug: await deps.slugs.ensure(o.id, o.name), avatar: avatars.get(o.id) ?? null, ...(await agentsPayload(deps, o.id, session.userId)) }))) };
}

export async function mePayload(s: Session, deps: AuthApiDeps): Promise<Record<string, unknown>> {
  const me = await deps.users.find(s.userId);
  return { userId: s.userId, organization: s.organization, role: s.role, expiresAt: s.expiresAt, operator: isOperator(me ?? { id: s.userId }) };
}

export async function createOrg(req: IncomingMessage, session: Session, deps: AuthApiDeps): Promise<unknown> {
  const body = await readJsonBody(req);
  const name = isRecord(body) && typeof body.name === 'string' ? body.name.trim() : '';
  if (!ORGANIZATION_NAME_RE.test(name)) throw new ApiError('the organization name must be 2 to 64 characters', 400);
  const refreshToken = refreshOf(body);
  if (!(await mayCreateOrganization(deps.users, session.userId)))
    throw new ApiError('Creating an organization needs an approved account. Join the waitlist, and you can create one once you are let in.', 403);
  await checkRefresh(deps, refreshToken, session.userId);
  const organization = await deps.directory.createOrganization(name, session.userId);
  log.info({ user: session.userId, organization, name }, 'auth: organization created');
  return tokensPayload(await renewSession(deps, { refreshToken, organization, expectUser: session.userId, remember: true }), deps);
}
