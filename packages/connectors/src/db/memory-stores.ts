import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { connectorPolicyOf, type ConnectorPolicy } from '@metro-labs/http/connector-policy';
import { openApprovalPreview } from '../memory-seal.js';
import type { Database } from './database.js';
import type { MemoryLoad } from './memory.js';
import { memoryNotes, memoryStoreAgents, memoryStores } from './memory-schema.js';
import { agents } from './schema.js';

export type StoreRow = typeof memoryStores.$inferSelect;

export interface AgentStore {
  id: string;
  name: string;
  slug: string;
  description: string;
  policy: string;
}

export const STORES_PER_AGENT_MAX = 8;

const CONNECTOR_PREFIX = 'memory:';

export const storeConnector = (store: string): string => `${CONNECTOR_PREFIX}${store}`;

export const storeOfConnector = (connector: string): string | null => (connector.startsWith(CONNECTOR_PREFIX) ? connector.slice(CONNECTOR_PREFIX.length) : null);

export const STORE_CONNECTOR_KEY = 'memory';

export interface SealedPreview {
  owner: string;
  connector: string;
  argsDigest: string;
  preview: string;
}

export function storePreview(key: Buffer, row: SealedPreview): string {
  const store = storeOfConnector(row.connector);
  return store === null ? row.preview : openApprovalPreview(key, row.owner, store, row.argsDigest, row.preview);
}

const UNREADABLE: ConnectorPolicy = { read: 'deny', write: 'deny' };

export function storePolicyOf(text: string): ConnectorPolicy {
  try {
    return connectorPolicyOf(JSON.parse(text));
  } catch {
    return UNREADABLE;
  }
}

export async function storeOf(db: Database, owner: string, id: string): Promise<StoreRow | null> {
  const rows = await db.select().from(memoryStores).where(and(eq(memoryStores.owner, owner), eq(memoryStores.id, id))).limit(1);
  return rows[0] ?? null;
}

export async function storesOf(db: Database, owner: string): Promise<StoreRow[]> {
  return db.select().from(memoryStores).where(eq(memoryStores.owner, owner)).orderBy(asc(memoryStores.name), asc(memoryStores.id));
}

export async function storeNames(db: Database, owner: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: memoryStores.id, name: memoryStores.name }).from(memoryStores).where(and(eq(memoryStores.owner, owner), inArray(memoryStores.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row.name]));
}

export async function agentStores(db: Database, owner: string, agent: string): Promise<AgentStore[]> {
  return db
    .select({ id: memoryStores.id, name: memoryStores.name, slug: memoryStores.slug, description: memoryStores.description, policy: memoryStoreAgents.policy })
    .from(memoryStoreAgents)
    .innerJoin(memoryStores, and(eq(memoryStores.id, memoryStoreAgents.store), eq(memoryStores.owner, owner)))
    .innerJoin(agents, and(eq(agents.id, memoryStoreAgents.agent), eq(agents.owner, owner)))
    .where(eq(memoryStoreAgents.agent, agent))
    .orderBy(asc(memoryStores.slug));
}

export async function storeLoads(db: Database, owner: string, ids: readonly string[]): Promise<Map<string, MemoryLoad>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ store: memoryNotes.store, notes: sql<number>`count(*)::float8`, bytes: sql<number>`coalesce(sum(${memoryNotes.size}), 0)::float8` })
    .from(memoryNotes)
    .where(and(eq(memoryNotes.owner, owner), inArray(memoryNotes.store, [...ids]), eq(memoryNotes.deleted, false)))
    .groupBy(memoryNotes.store);
  return new Map(rows.flatMap((row) => (row.store === null ? [] : [[row.store, { notes: row.notes, bytes: row.bytes }]])));
}
