import { and, asc, eq, isNotNull, or } from 'drizzle-orm';
import { newId } from '@metro-labs/core/ids';
import type { Database } from './client.js';
import { itemColumns, type GrantItem } from './grants.js';
import { itemBlocks, itemGrants, roleMembers, roles } from './schema.js';

const BLOCK_COLUMN = { connector: itemBlocks.connector, skill: itemBlocks.skill, memory: itemBlocks.store, machine: itemBlocks.machine, agent: itemBlocks.agent } as const;

const itemWhere = (owner: string, item: GrantItem) => and(eq(itemBlocks.owner, owner), item.kind === 'gateway' ? eq(itemBlocks.gateway, true) : eq(BLOCK_COLUMN[item.kind], item.id));

export async function blockedFrom(db: Database, owner: string, item: GrantItem): Promise<string[]> {
  const rows = await db.select({ member: itemBlocks.member }).from(itemBlocks).where(itemWhere(owner, item)).orderBy(asc(itemBlocks.createdAt), asc(itemBlocks.id));
  return rows.map((row) => row.member);
}

export async function blockItem(db: Database, change: { owner: string; item: GrantItem; member: string; by: string; now: number }): Promise<void> {
  await db
    .insert(itemBlocks)
    .values({ id: newId(), owner: change.owner, ...itemColumns(change.item), member: change.member, createdBy: change.by, createdAt: change.now })
    .onConflictDoNothing();
}

export async function unblockItem(db: Database, owner: string, item: GrantItem, member: string): Promise<void> {
  await db.delete(itemBlocks).where(and(itemWhere(owner, item), eq(itemBlocks.member, member)));
}

export interface MemberItem {
  item: GrantItem;
  own: boolean;
  roles: string[];
  blocked: boolean;
}

type ItemRow = Pick<typeof itemGrants.$inferSelect, 'connector' | 'skill' | 'store' | 'machine' | 'agent'>;

function itemOfRow(row: ItemRow): GrantItem {
  if (row.connector !== null) return { kind: 'connector', id: row.connector };
  if (row.skill !== null) return { kind: 'skill', id: row.skill };
  if (row.store !== null) return { kind: 'memory', id: row.store };
  if (row.machine !== null) return { kind: 'machine', id: row.machine };
  return row.agent === null ? { kind: 'gateway' } : { kind: 'agent', id: row.agent };
}

const keyOf = (item: GrantItem): string => (item.kind === 'gateway' ? 'gateway' : `${item.kind}:${item.id}`);

export async function memberItems(db: Database, owner: string, member: string): Promise<MemberItem[]> {
  const [grants, blocks] = await Promise.all([
    db
      .select({ connector: itemGrants.connector, skill: itemGrants.skill, store: itemGrants.store, machine: itemGrants.machine, agent: itemGrants.agent, role: itemGrants.role })
      .from(itemGrants)
      .leftJoin(roles, eq(roles.id, itemGrants.role))
      .leftJoin(roleMembers, and(eq(roleMembers.role, itemGrants.role), eq(roleMembers.membership, member)))
      .where(and(eq(itemGrants.owner, owner), or(eq(itemGrants.member, member), eq(roles.builtin, 'everyone'), isNotNull(roleMembers.membership))))
      .orderBy(asc(itemGrants.createdAt), asc(itemGrants.id)),
    db.select().from(itemBlocks).where(and(eq(itemBlocks.owner, owner), eq(itemBlocks.member, member))).orderBy(asc(itemBlocks.createdAt), asc(itemBlocks.id)),
  ]);
  const found = new Map<string, MemberItem>();
  const at = (row: ItemRow): MemberItem => {
    const item = itemOfRow(row);
    const held = found.get(keyOf(item)) ?? { item, own: false, roles: [], blocked: false };
    found.set(keyOf(item), held);
    return held;
  };
  for (const row of grants) {
    const held = at(row);
    if (row.role === null) held.own = true;
    else held.roles.push(row.role);
  }
  for (const row of blocks) at(row).blocked = true;
  return [...found.values()];
}
