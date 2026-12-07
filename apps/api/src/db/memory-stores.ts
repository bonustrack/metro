import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from '@metro-labs/connectors/db/database';
import { memoryStoreAgents, memoryStores } from '@metro-labs/connectors/db/memory-schema';
import type { StoreRow } from '@metro-labs/connectors/db/memory-stores';
import { agents } from '@metro-labs/connectors/db/schema';

export interface StoreAgentRow {
  store: string;
  agent: string;
  name: string | null;
  kind: string;
  policy: string;
}

export interface StoreChange {
  name?: string;
  slug?: string;
  description?: string;
}

export interface Assignment {
  store: string;
  agent: string;
  policy: string;
  at: number;
  by: string;
}

export type Assigned = 'added' | 'changed' | 'full';

export async function insertStore(db: Database, row: StoreRow): Promise<void> {
  await db.insert(memoryStores).values(row);
}

export async function changeStore(db: Database, owner: string, id: string, change: StoreChange): Promise<StoreRow | null> {
  if (Object.keys(change).length === 0) return (await db.select().from(memoryStores).where(and(eq(memoryStores.owner, owner), eq(memoryStores.id, id))))[0] ?? null;
  const rows = await db.update(memoryStores).set(change).where(and(eq(memoryStores.owner, owner), eq(memoryStores.id, id))).returning();
  return rows[0] ?? null;
}

export async function removeStore(db: Database, owner: string, id: string): Promise<boolean> {
  const rows = await db.delete(memoryStores).where(and(eq(memoryStores.owner, owner), eq(memoryStores.id, id))).returning({ id: memoryStores.id });
  return rows.length > 0;
}

export async function storeAgentsOf(db: Database, owner: string, stores: readonly string[]): Promise<StoreAgentRow[]> {
  if (stores.length === 0) return [];
  return db
    .select({ store: memoryStoreAgents.store, agent: memoryStoreAgents.agent, name: sql<string | null>`coalesce(${agents.name}, ${agents.host})`, kind: agents.kind, policy: memoryStoreAgents.policy })
    .from(memoryStoreAgents)
    .innerJoin(agents, and(eq(agents.id, memoryStoreAgents.agent), eq(agents.owner, owner)))
    .where(inArray(memoryStoreAgents.store, [...stores]))
    .orderBy(asc(agents.name), asc(agents.id));
}

export async function lockedAgent(tx: Database, owner: string, agent: string): Promise<boolean> {
  const rows = await tx.select({ id: agents.id }).from(agents).where(and(eq(agents.owner, owner), eq(agents.id, agent))).for('update');
  return rows.length > 0;
}

export async function assignStore(tx: Database, row: Assignment, max: number): Promise<Assigned> {
  const held = await tx
    .update(memoryStoreAgents)
    .set({ policy: row.policy })
    .where(and(eq(memoryStoreAgents.store, row.store), eq(memoryStoreAgents.agent, row.agent)))
    .returning({ store: memoryStoreAgents.store });
  if (held.length > 0) return 'changed';
  if ((await tx.$count(memoryStoreAgents, and(eq(memoryStoreAgents.agent, row.agent), ne(memoryStoreAgents.store, row.agent)))) >= max) return 'full';
  await tx.insert(memoryStoreAgents).values({ store: row.store, agent: row.agent, policy: row.policy, createdAt: row.at, createdBy: row.by });
  return 'added';
}

export async function unassignStore(db: Database, store: string, agent: string): Promise<boolean> {
  const rows = await db
    .delete(memoryStoreAgents)
    .where(and(eq(memoryStoreAgents.store, store), eq(memoryStoreAgents.agent, agent)))
    .returning({ store: memoryStoreAgents.store });
  return rows.length > 0;
}

export async function agentsAmong(db: Database, owner: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.owner, owner), inArray(agents.id, [...ids])));
  return new Set(rows.map((row) => row.id));
}

export async function agentsWithoutCollection(db: Database, owner: string): Promise<string[]> {
  const rows = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.owner, owner), sql`not exists (select 1 from ${memoryStores} where ${memoryStores.id} = ${agents.id})`));
  return rows.map((row) => row.id);
}
