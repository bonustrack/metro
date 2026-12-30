import { and, eq, exists, isNull, notExists, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import { connectorPolicyOf, type ConnectorPolicy } from '@metro-labs/http/connector-policy';
import type { Database } from './database.js';
import { memberships } from './member-schema.js';
import type { MemberIdentity } from './member-tokens.js';
import { itemBlocks, itemGrants, roleMembers, roles } from './role-schema.js';
import { memberTokens } from './schema.js';

export const GATEWAY_NOT_SHARED = 'The gateway is not shared with you. An admin can allow it.';

const ONE = { one: sql`1` };

const toEveryone = (db: Database, owner: string): SQL => exists(db.select(ONE).from(roles).where(and(eq(roles.id, itemGrants.role), eq(roles.owner, owner), eq(roles.builtin, 'everyone'))));

export const everyoneReaches = (db: Database, owner: string): SQL => and(eq(itemGrants.owner, owner), toEveryone(db, owner)) ?? sql`false`;

const sameItem = or(
  eq(itemBlocks.connector, itemGrants.connector),
  eq(itemBlocks.skill, itemGrants.skill),
  eq(itemBlocks.store, itemGrants.store),
  eq(itemBlocks.machine, itemGrants.machine),
  eq(itemBlocks.agent, itemGrants.agent),
  and(itemBlocks.gateway, itemGrants.gateway),
);

export const notBlocked = (db: Database, membership: string | SQLWrapper): SQL => notExists(db.select(ONE).from(itemBlocks).where(and(eq(itemBlocks.member, membership), sameItem)));

export function grantReaches(db: Database, owner: string, membership: string | SQLWrapper): SQL {
  const everyone = toEveryone(db, owner);
  const inRole = exists(
    db
      .select(ONE)
      .from(roleMembers)
      .innerJoin(roles, and(eq(roles.id, roleMembers.role), eq(roles.owner, owner)))
      .where(and(eq(roleMembers.role, itemGrants.role), eq(roleMembers.membership, membership))),
  );
  return and(eq(itemGrants.owner, owner), or(everyone, inRole, eq(itemGrants.member, membership)), notBlocked(db, membership)) ?? sql`false`;
}

export function memberHeld(db: Database, identity: MemberIdentity): SQL {
  const seat = and(eq(memberships.id, identity.membership), eq(memberships.organization, identity.owner), identity.admin ? eq(memberships.role, 'admin') : undefined);
  const key = and(eq(memberTokens.id, identity.tokenId), eq(memberTokens.membership, identity.membership), eq(memberTokens.owner, identity.owner), isNull(memberTokens.revokedAt));
  return and(exists(db.select(ONE).from(memberships).where(seat)), exists(db.select(ONE).from(memberTokens).where(key))) ?? sql`false`;
}

const DENY_ALL: ConnectorPolicy = { read: 'deny', write: 'deny' };

export function grantPolicyOf(text: string | null): ConnectorPolicy {
  if (text === null) return {};
  try {
    return connectorPolicyOf(JSON.parse(text));
  } catch {
    return DENY_ALL;
  }
}

export async function gatewayGranted(db: Database, owner: string, membership: string | null): Promise<boolean> {
  const reaches = membership === null ? everyoneReaches(db, owner) : grantReaches(db, owner, membership);
  const rows = await db.select(ONE).from(itemGrants).where(and(eq(itemGrants.gateway, true), reaches)).limit(1);
  return rows.length > 0;
}

export async function gatewayAllowed(db: Database, identity: MemberIdentity): Promise<boolean> {
  return identity.admin || gatewayGranted(db, identity.owner, identity.membership);
}

export async function seatHasGateway(db: Database, owner: string, membership: string): Promise<boolean> {
  const rows = await db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.id, membership), eq(memberships.organization, owner))).limit(1);
  return rows[0] !== undefined && (rows[0].role === 'admin' || (await gatewayGranted(db, owner, membership)));
}

export async function requireSeatGateway(db: Database, owner: string, membership: string): Promise<void> {
  if (!(await seatHasGateway(db, owner, membership))) throw new ApiError(GATEWAY_NOT_SHARED, 403);
}
