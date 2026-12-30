import { and, count, eq, isNull } from 'drizzle-orm';
import type { Database } from './client.js';
import { accountId } from './account-ids.js';
import { memberships, roleMembers, roles } from './schema.js';

export const EVERYONE = 'Everyone';
export const ROLES_MAX = 50;

export interface RoleRow {
  id: string;
  name: string;
  builtin: 'everyone' | null;
  members: string[];
  createdAt: number;
}

export interface NewRole {
  owner: string;
  name: string;
  by: string;
  now: number;
}

export async function ensureEveryone(db: Database, owner: string, now: number): Promise<void> {
  await db.insert(roles).values({ id: accountId('role', now), owner, name: EVERYONE, builtin: 'everyone', createdBy: 'metro', createdAt: now, updatedAt: now }).onConflictDoNothing();
}

const byName = (a: RoleRow, b: RoleRow): number =>
  Number(b.builtin === 'everyone') - Number(a.builtin === 'everyone') || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || (a.id < b.id ? -1 : 1);

export async function listRoles(db: Database, owner: string): Promise<RoleRow[]> {
  const rows = await db
    .select({ id: roles.id, name: roles.name, builtin: roles.builtin, createdAt: roles.createdAt, member: roleMembers.membership })
    .from(roles)
    .leftJoin(roleMembers, eq(roleMembers.role, roles.id))
    .where(eq(roles.owner, owner));
  const found = new Map<string, RoleRow>();
  for (const row of rows) {
    const role = found.get(row.id) ?? { id: row.id, name: row.name, builtin: row.builtin ?? null, members: [], createdAt: row.createdAt };
    if (row.member !== null) role.members.push(row.member);
    found.set(row.id, role);
  }
  return [...found.values()].map((role) => ({ ...role, members: role.members.sort() })).sort(byName);
}

export async function roleIn(db: Database, owner: string, id: string): Promise<RoleRow | null> {
  return (await listRoles(db, owner)).find((role) => role.id === id) ?? null;
}

export async function ownRoleCount(db: Database, owner: string): Promise<number> {
  const rows = await db.select({ n: count() }).from(roles).where(and(eq(roles.owner, owner), isNull(roles.builtin)));
  return rows[0]?.n ?? 0;
}

export async function insertRole(db: Database, role: NewRole): Promise<string> {
  const id = accountId('role', role.now);
  await db.insert(roles).values({ id, owner: role.owner, name: role.name, builtin: null, createdBy: role.by, createdAt: role.now, updatedAt: role.now });
  return id;
}

export async function renameRole(db: Database, owner: string, id: string, name: string, now: number): Promise<void> {
  await db.update(roles).set({ name, updatedAt: now }).where(and(eq(roles.owner, owner), eq(roles.id, id), isNull(roles.builtin)));
}

export async function deleteRole(db: Database, owner: string, id: string): Promise<void> {
  await db.delete(roles).where(and(eq(roles.owner, owner), eq(roles.id, id), isNull(roles.builtin)));
}

export async function membershipIn(db: Database, owner: string, membership: string): Promise<boolean> {
  const rows = await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.organization, owner), eq(memberships.id, membership)));
  return rows.length > 0;
}

export async function memberRole(db: Database, owner: string, membership: string): Promise<'admin' | 'member' | null> {
  const rows = await db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.organization, owner), eq(memberships.id, membership)));
  return rows[0]?.role ?? null;
}

export async function addRoleMember(db: Database, role: string, membership: string, by: string, now: number): Promise<void> {
  await db.insert(roleMembers).values({ role, membership, addedBy: by, addedAt: now }).onConflictDoNothing();
}

export async function removeRoleMember(db: Database, role: string, membership: string): Promise<void> {
  await db.delete(roleMembers).where(and(eq(roleMembers.role, role), eq(roleMembers.membership, membership)));
}
