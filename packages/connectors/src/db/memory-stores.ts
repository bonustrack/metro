import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, like, ne, notExists, or, sql } from 'drizzle-orm';
import { connectorPolicyOf, type ConnectorPolicy } from '@metro-labs/http/connector-policy';
import { openApprovalPreview } from '../memory-seal.js';
import { agentGranted } from './agent-access.js';
import type { Database } from './database.js';
import type { MemoryLoad } from './memory.js';
import { memoryNotes, memoryStoreAgents, memoryStores } from './memory-schema.js';
import { grantReaches, memberHeld } from './member-access.js';
import type { MemberIdentity } from './member-tokens.js';
import { itemBlocks, itemGrants } from './role-schema.js';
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

export const STORE_CONNECTOR_KEY = 'Memory';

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
    .where(and(eq(memoryStoreAgents.agent, agent), ne(memoryStores.id, agent)))
    .orderBy(asc(memoryStores.slug));
}

export interface MemberStore {
  id: string;
  name: string;
  slug: string;
  description: string;
  grants: readonly (string | null)[] | null;
}

export async function memberStores(db: Database, identity: MemberIdentity): Promise<MemberStore[]> {
  const columns = { id: memoryStores.id, name: memoryStores.name, slug: memoryStores.slug, description: memoryStores.description };
  const held = and(eq(memoryStores.owner, identity.owner), memberHeld(db, identity));
  if (identity.admin) return (await db.select(columns).from(memoryStores).where(held).orderBy(asc(memoryStores.slug))).map((row) => ({ ...row, grants: null }));
  const ownerless = notExists(db.select({ id: agents.id }).from(agents).where(eq(agents.id, memoryStores.id)));
  return db
    .select({ ...columns, grants: sql<(string | null)[]>`array_agg(${itemGrants.policy})` })
    .from(memoryStores)
    .innerJoin(itemGrants, and(eq(itemGrants.store, memoryStores.id), grantReaches(db, identity.owner, identity.membership)))
    .where(and(held, or(ownerless, agentGranted(db, identity.owner, identity.membership, memoryStores.id))))
    .groupBy(memoryStores.id)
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

const STORE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,33}[a-z0-9])?$/;
const OWN_NAME_MAX = 55;
const OWN_SUFFIX = "'s memory";
const SLUG_TRIES = 20;

function ownCollectionName(name: string | null, slug: string | null, host: string | null): string {
  const named = [name?.replace(/\p{Cc}/gu, ' ').trim(), slug, host].find((text) => text !== undefined && text !== null && text !== '');
  return `${(named ?? 'Agent').slice(0, OWN_NAME_MAX)}${OWN_SUFFIX}`;
}

const md5Of = (text: string): string => createHash('md5').update(text).digest('hex');

const ownSlugBase = (agent: string, slug: string | null): string => (slug !== null && STORE_SLUG_RE.test(slug) ? slug : `agent-${md5Of(agent).slice(0, 8)}`);

export async function storeSlugsLike(db: Database, owner: string, base: string): Promise<Set<string>> {
  const rows = await db
    .select({ slug: memoryStores.slug })
    .from(memoryStores)
    .where(and(eq(memoryStores.owner, owner), or(eq(memoryStores.slug, base), like(memoryStores.slug, `${base}-%`))));
  return new Set(rows.map((row) => row.slug));
}

async function freeOwnSlug(db: Database, owner: string, agent: string, slug: string | null): Promise<string> {
  const base = ownSlugBase(agent, slug);
  const taken = await storeSlugsLike(db, owner, base);
  if (!taken.has(base)) return base;
  for (let n = 2; n <= SLUG_TRIES; n += 1) if (!taken.has(`${base}-${String(n)}`)) return `${base}-${String(n)}`;
  return `${base}-${md5Of(`${agent}\n${String(Date.now())}`).slice(0, 4)}`;
}

export async function ensureOwnCollection(db: Database, owner: string, agent: string, now: number): Promise<void> {
  if ((await db.select({ id: memoryStores.id }).from(memoryStores).where(eq(memoryStores.id, agent)).limit(1)).length > 0) return;
  const row = (await db.select({ name: agents.name, slug: agents.slug, host: agents.host }).from(agents).where(and(eq(agents.id, agent), eq(agents.owner, owner))))[0];
  if (row === undefined) return;
  const slug = await freeOwnSlug(db, owner, agent, row.slug);
  await db.insert(memoryStores).values({ id: agent, owner, name: ownCollectionName(row.name, row.slug, row.host), slug, description: '', createdAt: now, createdBy: 'metro' }).onConflictDoNothing();
  await giveOwnCollection(db, agent, now);
}

async function giveOwnCollection(db: Database, agent: string, now: number): Promise<void> {
  await db.insert(memoryStoreAgents).values({ store: agent, agent, policy: '{}', createdAt: now, createdBy: 'metro' }).onConflictDoNothing();
}

export async function moveOwnCollection(db: Database, agent: string, from: string, to: string, now: number): Promise<void> {
  await db.delete(memoryStoreAgents).where(eq(memoryStoreAgents.store, agent));
  await db.delete(itemGrants).where(eq(itemGrants.store, agent));
  await db.delete(itemBlocks).where(eq(itemBlocks.store, agent));
  const held = (await db.select({ slug: memoryStores.slug }).from(memoryStores).where(and(eq(memoryStores.id, agent), eq(memoryStores.owner, from))))[0];
  if (held !== undefined) await db.update(memoryStores).set({ owner: to, slug: await freeOwnSlug(db, to, agent, held.slug) }).where(eq(memoryStores.id, agent));
  await ensureOwnCollection(db, to, agent, now);
  await giveOwnCollection(db, agent, now);
}
