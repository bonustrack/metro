import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { TOKEN_LABEL_MAX, TOKEN_SCOPES, type TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import { GATEWAY_NOT_SHARED } from '@metro-labs/connectors/db/member-access';
import { createMemberToken, listMemberTokens, membershipOf, revokeMemberToken, type MemberTokenRow } from '@metro-labs/connectors/db/member-tokens';
import type { Database } from '../db/client.js';
import { accessOf } from '../roles/access.js';
import { admin, type Caller } from '../roles/roles.js';
import { membershipIn } from '../db/roles.js';

export interface AccessDeps {
  db: () => Database;
  now: () => number;
  seal: () => Buffer | null;
}

export interface MemberKey {
  id: string;
  label: string;
  scopes: TokenScope[];
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

const keyView = (row: MemberTokenRow): MemberKey => ({
  id: row.id,
  label: row.label,
  scopes: TOKEN_SCOPES.filter((scope) => row.scopes.includes(scope)),
  createdAt: row.createdAt,
  lastUsedAt: row.lastUsedAt,
  revokedAt: row.revokedAt,
});

export async function seatOf(db: Database, caller: Caller): Promise<string> {
  const seat = await membershipOf(db, caller.owner, caller.session.userId);
  if (seat === null) throw new ApiError('You are no longer a member of this organization.', 403);
  return seat.id;
}

function labelOf(body: unknown): string {
  const raw = isRecord(body) && typeof body.label === 'string' ? body.label : '';
  const label = raw.replace(/\p{Cc}/gu, '').trim();
  if (label === '' || label.length > TOKEN_LABEL_MAX) throw new ApiError(`Give the key a name of 1 to ${String(TOKEN_LABEL_MAX)} characters.`, 400);
  return label;
}

const SCOPES_HINT = `Give the key access to connectors, the gateway, memory, or several of them: "scopes" is a list taken from ${TOKEN_SCOPES.map((scope) => `"${scope}"`).join(', ')}.`;

function scopesOf(body: unknown): TokenScope[] {
  const raw = isRecord(body) ? body.scopes : undefined;
  if (raw === undefined) return ['connectors'];
  if (!Array.isArray(raw) || raw.length === 0 || raw.some((scope) => !(TOKEN_SCOPES as readonly unknown[]).includes(scope))) throw new ApiError(SCOPES_HINT, 400);
  return TOKEN_SCOPES.filter((scope) => raw.includes(scope));
}

const gatewayOpen = async (db: Database, caller: Caller): Promise<boolean> => {
  const access = await accessOf(db, caller.session);
  return access.admin || access.gateway;
};

export async function ownAccess(deps: AccessDeps, caller: Caller): Promise<{ keys: MemberKey[]; gateway: boolean }> {
  const db = deps.db();
  const seat = await seatOf(db, caller);
  const [rows, gateway] = await Promise.all([listMemberTokens(db, caller.owner, seat), gatewayOpen(db, caller)]);
  return { keys: rows.map(keyView), gateway };
}

export async function newOwnKey(deps: AccessDeps, caller: Caller, body: unknown): Promise<{ key: MemberKey; token: string }> {
  const label = labelOf(body);
  const scopes = scopesOf(body);
  const db = deps.db();
  const seat = await seatOf(db, caller);
  if (scopes.includes('gateway') && !(await gatewayOpen(db, caller))) throw new ApiError(GATEWAY_NOT_SHARED, 403);
  const made = await createMemberToken(db, { owner: caller.owner, membership: seat, label, now: deps.now(), scopes });
  log.info({ owner: caller.owner, membership: seat, key: made.row.id, scopes, by: caller.session.userId }, 'access: a member made a key of their own');
  return { key: keyView(made.row), token: made.token };
}

export async function dropOwnKey(deps: AccessDeps, caller: Caller, id: string): Promise<{ revoked: true }> {
  const db = deps.db();
  const seat = await seatOf(db, caller);
  await revokeMemberToken(db, caller.owner, seat, id, deps.now());
  log.info({ owner: caller.owner, membership: seat, key: id, by: caller.session.userId }, 'access: a member revoked a key of their own');
  return { revoked: true };
}

async function memberOf(deps: AccessDeps, caller: Caller, membership: string): Promise<Database> {
  admin(caller, "see or revoke a member's keys");
  const db = deps.db();
  if (!(await membershipIn(db, caller.owner, membership))) throw new ApiError('no such member', 404);
  return db;
}

export async function memberKeys(deps: AccessDeps, caller: Caller, membership: string): Promise<{ keys: MemberKey[] }> {
  const db = await memberOf(deps, caller, membership);
  return { keys: (await listMemberTokens(db, caller.owner, membership)).map(keyView) };
}

export async function dropMemberKey(deps: AccessDeps, caller: Caller, membership: string, id: string): Promise<{ revoked: true }> {
  const db = await memberOf(deps, caller, membership);
  await revokeMemberToken(db, caller.owner, membership, id, deps.now());
  log.info({ owner: caller.owner, membership, key: id, by: caller.session.userId }, "access: an admin revoked a member's key");
  return { revoked: true };
}
