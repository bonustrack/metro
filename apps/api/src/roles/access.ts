import { and, eq, isNotNull, or } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import type { Database } from '@metro-labs/connectors/db/database';
import { itemGrants, memberships, roleMembers, roles } from '../db/schema.js';

export const GATEWAY_NOT_SHARED = 'The gateway is not shared with you. An admin can allow it.';

export interface Access {
  admin: boolean;
  connectors: ReadonlySet<string>;
  skills: ReadonlySet<string>;
  stores: ReadonlySet<string>;
  machines: ReadonlySet<string>;
  gateway: boolean;
}

export type AccessReader = (session: Session) => Promise<Access>;

const NONE: ReadonlySet<string> = new Set();

const ADMIN: Access = { admin: true, connectors: NONE, skills: NONE, stores: NONE, machines: NONE, gateway: true };

const NOTHING: Access = { admin: false, connectors: NONE, skills: NONE, stores: NONE, machines: NONE, gateway: false };

async function grantedRows(db: Database, owner: string, user: string): Promise<{ connector: string | null; skill: string | null; store: string | null; machine: string | null; gateway: boolean }[]> {
  return db
    .select({ connector: itemGrants.connector, skill: itemGrants.skill, store: itemGrants.store, machine: itemGrants.machine, gateway: itemGrants.gateway })
    .from(itemGrants)
    .leftJoin(roles, and(eq(roles.id, itemGrants.role), eq(roles.owner, owner)))
    .leftJoin(memberships, and(eq(memberships.organization, owner), eq(memberships.userId, user)))
    .leftJoin(roleMembers, and(eq(roleMembers.role, itemGrants.role), eq(roleMembers.membership, memberships.id)))
    .where(and(eq(itemGrants.owner, owner), or(eq(roles.builtin, 'everyone'), isNotNull(roleMembers.membership), eq(itemGrants.member, memberships.id))));
}

export async function accessOf(db: Database, session: Session): Promise<Access> {
  if (session.role === 'admin') return ADMIN;
  if (session.organization === null) return NOTHING;
  const rows = await grantedRows(db, session.organization, session.userId);
  const ids = (pick: (row: (typeof rows)[number]) => string | null): Set<string> => new Set(rows.flatMap((row) => pick(row) ?? []));
  return { admin: false, connectors: ids((row) => row.connector), skills: ids((row) => row.skill), stores: ids((row) => row.store), machines: ids((row) => row.machine), gateway: rows.some((row) => row.gateway) };
}

export const accessReader =
  (db: () => Database): AccessReader =>
  (session) =>
    accessOf(db(), session);

export const mayConnector = (access: Access, id: string | null): boolean => access.admin || (id !== null && access.connectors.has(id));

export const maySkill = (access: Access, id: string): boolean => access.admin || access.skills.has(id);

export const mayStore = (access: Access, id: string): boolean => access.admin || access.stores.has(id);

export const mayMachine = (access: Access, id: string): boolean => access.admin || access.machines.has(id);

const mayGateway = (access: Access): boolean => access.admin || access.gateway;

export const shownIds = (access: Access, ids: ReadonlySet<string>): readonly string[] | undefined => (access.admin ? undefined : [...ids]);

export function requireGateway(access: Access): void {
  if (!mayGateway(access)) throw new ApiError(GATEWAY_NOT_SHARED, 403);
}
