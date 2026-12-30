import { and, asc, eq, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { newId } from '@metro-labs/core/ids';
import type { Database } from './client.js';
import { agents, connectors, itemGrants, memoryStores, roleMembers, roles, skills } from './schema.js';

export type GrantItem = { kind: 'connector' | 'skill' | 'memory' | 'machine' | 'agent'; id: string } | { kind: 'gateway' };

export interface GrantSubject {
  kind: 'role' | 'member';
  id: string;
}

export interface GrantRow {
  subject: GrantSubject;
  policy: string | null;
  createdAt: number;
}

export interface GrantChange {
  owner: string;
  item: GrantItem;
  subject: GrantSubject;
  policy: string | null;
  by: string;
  now: number;
}

export const FULL_ACCESS = '{}';

const ITEM_COLUMN = { connector: itemGrants.connector, skill: itemGrants.skill, memory: itemGrants.store, machine: itemGrants.machine, agent: itemGrants.agent } as const;

const ITEM_TABLE = { connector: connectors, skill: skills, memory: memoryStores, agent: agents } as const;

function itemWhere(owner: string, item: GrantItem): SQL | undefined {
  if (item.kind === 'gateway') return and(eq(itemGrants.owner, owner), eq(itemGrants.gateway, true));
  return and(eq(itemGrants.owner, owner), eq(ITEM_COLUMN[item.kind], item.id));
}

const subjectWhere = (subject: GrantSubject): SQL => (subject.kind === 'role' ? eq(itemGrants.role, subject.id) : eq(itemGrants.member, subject.id));

export const itemColumns = (item: GrantItem): Pick<typeof itemGrants.$inferInsert, 'connector' | 'skill' | 'store' | 'machine' | 'agent' | 'gateway'> => ({
  connector: item.kind === 'connector' ? item.id : null,
  skill: item.kind === 'skill' ? item.id : null,
  store: item.kind === 'memory' ? item.id : null,
  machine: item.kind === 'machine' ? item.id : null,
  agent: item.kind === 'agent' ? item.id : null,
  gateway: item.kind === 'gateway',
});

export async function itemIn(db: Database, owner: string, item: GrantItem): Promise<boolean> {
  if (item.kind === 'gateway') return true;
  if (item.kind === 'machine') return (await db.select({ id: agents.id }).from(agents).where(and(eq(agents.owner, owner), eq(agents.id, item.id), eq(agents.kind, 'box')))).length > 0;
  const table = ITEM_TABLE[item.kind];
  const rows = await db.select({ id: table.id }).from(table).where(and(eq(table.owner, owner), eq(table.id, item.id)));
  return rows.length > 0;
}

export async function listGrants(db: Database, owner: string, item: GrantItem): Promise<GrantRow[]> {
  const rows = await db
    .select({ role: itemGrants.role, member: itemGrants.member, policy: itemGrants.policy, createdAt: itemGrants.createdAt })
    .from(itemGrants)
    .leftJoin(roles, eq(roles.id, itemGrants.role))
    .where(itemWhere(owner, item))
    .orderBy(sql`${itemGrants.role} IS NULL`, sql`${roles.builtin} IS NULL`, asc(itemGrants.createdAt), asc(itemGrants.id));
  return rows.map((row) => ({ subject: row.role !== null ? { kind: 'role', id: row.role } : { kind: 'member', id: row.member ?? '' }, policy: row.policy, createdAt: row.createdAt }));
}

export async function putGrant(db: Database, change: GrantChange): Promise<void> {
  const subject = change.subject.kind === 'role' ? { role: change.subject.id, member: null } : { role: null, member: change.subject.id };
  const inserted = await db
    .insert(itemGrants)
    .values({ id: newId(), owner: change.owner, ...itemColumns(change.item), ...subject, policy: change.policy, createdBy: change.by, createdAt: change.now })
    .onConflictDoNothing()
    .returning({ id: itemGrants.id });
  if (inserted.length > 0) return;
  await db.update(itemGrants).set({ policy: change.policy }).where(and(itemWhere(change.owner, change.item), subjectWhere(change.subject)));
}

export async function memberReach(db: Database, owner: string, item: GrantItem, member: string): Promise<{ own: boolean; ruled: boolean; roles: boolean }> {
  const rows = await db
    .select({ member: itemGrants.member, policy: itemGrants.policy })
    .from(itemGrants)
    .leftJoin(roles, eq(roles.id, itemGrants.role))
    .leftJoin(roleMembers, and(eq(roleMembers.role, itemGrants.role), eq(roleMembers.membership, member)))
    .where(and(itemWhere(owner, item), or(eq(itemGrants.member, member), eq(roles.builtin, 'everyone'), isNotNull(roleMembers.membership))));
  const own = rows.find((row) => row.member !== null);
  return { own: own !== undefined, ruled: (own?.policy ?? FULL_ACCESS) !== FULL_ACCESS, roles: rows.some((row) => row.member === null) };
}

export async function deleteGrant(db: Database, owner: string, item: GrantItem, subject: GrantSubject): Promise<void> {
  await db.delete(itemGrants).where(and(itemWhere(owner, item), subjectWhere(subject)));
}
