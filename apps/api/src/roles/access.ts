import { and, eq, isNotNull, or } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import type { Database } from '@metro-labs/connectors/db/database';
import { GATEWAY_NOT_SHARED, notBlocked } from '@metro-labs/connectors/db/member-access';
import { agents, itemGrants, memberships, roleMembers, roles } from '../db/schema.js';

export interface Access {
  admin: boolean;
  connectors: ReadonlySet<string>;
  skills: ReadonlySet<string>;
  stores: ReadonlySet<string>;
  machines: ReadonlySet<string>;
  agents: ReadonlySet<string>;
  gateway: boolean;
}

export type AccessReader = (session: Session) => Promise<Access>;

const NONE: ReadonlySet<string> = new Set();

const ADMIN: Access = { admin: true, connectors: NONE, skills: NONE, stores: NONE, machines: NONE, agents: NONE, gateway: true };

const NOTHING: Access = { admin: false, connectors: NONE, skills: NONE, stores: NONE, machines: NONE, agents: NONE, gateway: false };

async function grantedRows(db: Database, owner: string, user: string): Promise<{ connector: string | null; skill: string | null; store: string | null; machine: string | null; agent: string | null; ownStore: string | null; gateway: boolean }[]> {
  return db
    .select({ connector: itemGrants.connector, skill: itemGrants.skill, store: itemGrants.store, machine: itemGrants.machine, agent: itemGrants.agent, ownStore: agents.id, gateway: itemGrants.gateway })
    .from(itemGrants)
    .leftJoin(roles, and(eq(roles.id, itemGrants.role), eq(roles.owner, owner)))
    .leftJoin(agents, eq(agents.id, itemGrants.store))
    .leftJoin(memberships, and(eq(memberships.organization, owner), eq(memberships.userId, user)))
    .leftJoin(roleMembers, and(eq(roleMembers.role, itemGrants.role), eq(roleMembers.membership, memberships.id)))
    .where(and(eq(itemGrants.owner, owner), or(eq(roles.builtin, 'everyone'), isNotNull(roleMembers.membership), eq(itemGrants.member, memberships.id)), notBlocked(db, memberships.id)));
}

export async function accessOf(db: Database, session: Session): Promise<Access> {
  if (session.role === 'admin') return ADMIN;
  if (session.organization === null) return NOTHING;
  const rows = await grantedRows(db, session.organization, session.userId);
  const ids = (pick: (row: (typeof rows)[number]) => string | null): Set<string> => new Set(rows.flatMap((row) => pick(row) ?? []));
  const mine = ids((row) => row.agent);
  return {
    admin: false,
    connectors: ids((row) => row.connector),
    skills: ids((row) => row.skill),
    stores: ids((row) => (row.ownStore === null || mine.has(row.ownStore) ? row.store : null)),
    machines: ids((row) => (row.machine !== null && mine.has(row.machine) ? row.machine : null)),
    agents: mine,
    gateway: rows.some((row) => row.gateway),
  };
}

export const accessReader =
  (db: () => Database): AccessReader =>
  (session) =>
    accessOf(db(), session);

export const mayConnector = (access: Access, id: string | null): boolean => access.admin || (id !== null && access.connectors.has(id));

export const maySkill = (access: Access, id: string): boolean => access.admin || access.skills.has(id);

export const mayStore = (access: Access, id: string): boolean => access.admin || access.stores.has(id);

export const mayAgent = (access: Access, id: string): boolean => access.admin || access.agents.has(id);

export const mayMachine = (access: Access, id: string): boolean => access.admin || access.machines.has(id);

const mayGateway = (access: Access): boolean => access.admin || access.gateway;

export const shownIds = (access: Access, ids: ReadonlySet<string>): readonly string[] | undefined => (access.admin ? undefined : [...ids]);

export function requireGateway(access: Access): void {
  if (!mayGateway(access)) throw new ApiError(GATEWAY_NOT_SHARED, 403);
}
