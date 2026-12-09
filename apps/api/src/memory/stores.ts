import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { connectorPolicyOf, type ConnectorPolicy } from '@metro-labs/http/connector-policy';
import type { Database } from '@metro-labs/connectors/db/database';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import { ensureOwnCollection, storeLoads, storeOf, storePolicyOf, storesOf, storeSlugsLike, STORES_PER_AGENT_MAX, type StoreRow } from '@metro-labs/connectors/db/memory-stores';
import { memoryAgent } from '@metro-labs/connectors/db/memory';
import { noStore, type MemoryDeps } from '@metro-labs/connectors/memory-model';
import { agentsAmong, agentsWithoutCollection, assignStore, changeStore, insertStore, lockedAgent, removeStore, storeAgentsOf, unassignStore, type StoreAgentRow, type StoreChange } from '../db/memory-stores.js';
import { accessOf, mayStore } from '../roles/access.js';
import { admin, agentId, noAgent, ownedStore, storeId, type Caller } from './model.js';

const NAME_MAX = 64;
const DESCRIPTION_MAX = 500;
const SLUG_MAX = 40;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const SLUG_TRIES = 5;

interface StoreAgentView {
  agent: string;
  name: string | null;
  kind: 'box' | 'remote';
  policy: ConnectorPolicy;
  own: boolean;
}

export interface StoreView {
  id: string;
  name: string;
  slug: string;
  description: string;
  notes: number;
  bytes: number;
  createdAt: number;
  createdBy: string;
  ownAgent: string | null;
  agents: StoreAgentView[];
}

const fieldOf = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

const flat = (text: string): string => text.replace(/\p{Cc}/gu, ' ').trim();

function nameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? flat(raw) : '';
  if (name === '' || name.length > NAME_MAX) throw new ApiError(`Give the collection a name of 1 to ${String(NAME_MAX)} characters.`, 400);
  return name;
}

function descriptionOf(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') throw new ApiError('description must be text.', 400);
  const text = raw.trim();
  if (text.length > DESCRIPTION_MAX) throw new ApiError(`A description holds ${String(DESCRIPTION_MAX)} characters at most.`, 400);
  return text;
}

function slugOf(raw: unknown): string {
  const slug = typeof raw === 'string' ? raw.trim() : '';
  if (!SLUG_RE.test(slug)) throw new ApiError(`A collection's slug is 1 to ${String(SLUG_MAX)} lowercase letters, digits and dashes, not starting or ending with a dash.`, 400);
  return slug;
}

function slugFrom(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
  return base === '' ? 'collection' : base;
}

const suffixed = (base: string, n: number): string => `${base.slice(0, SLUG_MAX - 1 - String(n).length).replace(/-+$/g, '')}-${String(n)}`;

async function freeSlug(db: Database, owner: string, name: string): Promise<string> {
  const base = slugFrom(name);
  const taken = await storeSlugsLike(db, owner, base);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(suffixed(base, n))) return suffixed(base, n);
}

const kindOf = (kind: string): 'box' | 'remote' => (kind === 'remote' ? 'remote' : 'box');

const agentView = (row: StoreAgentRow): StoreAgentView => ({ agent: row.agent, name: row.name, kind: kindOf(row.kind), policy: storePolicyOf(row.policy), own: row.agent === row.store });

async function viewsOf(db: Database, owner: string, rows: readonly StoreRow[]): Promise<StoreView[]> {
  const ids = rows.map((row) => row.id);
  const [loads, assigned, owners] = await Promise.all([storeLoads(db, owner, ids), storeAgentsOf(db, owner, ids), agentsAmong(db, owner, ids)]);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    notes: loads.get(row.id)?.notes ?? 0,
    bytes: loads.get(row.id)?.bytes ?? 0,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    ownAgent: owners.has(row.id) ? row.id : null,
    agents: assigned.filter((agent) => agent.store === row.id).map(agentView),
  }));
}

async function viewOf(db: Database, owner: string, row: StoreRow): Promise<{ store: StoreView }> {
  const [store] = await viewsOf(db, owner, [row]);
  if (store === undefined) throw noStore();
  return { store };
}

async function heldStore(db: Database, caller: Caller, raw: string): Promise<StoreRow> {
  const row = await storeOf(db, caller.owner, storeId(raw));
  if (row === null) throw noStore();
  return row;
}

export async function listStores(deps: MemoryDeps, caller: Caller): Promise<{ stores: StoreView[] }> {
  const db = deps.db();
  for (const agent of await agentsWithoutCollection(db, caller.owner)) await ensureOwnCollection(db, caller.owner, agent, deps.now());
  const access = await accessOf(db, caller.session);
  return { stores: await viewsOf(db, caller.owner, (await storesOf(db, caller.owner)).filter((row) => mayStore(access, row.id))) };
}

export async function createStore(deps: MemoryDeps, caller: Caller, body: unknown): Promise<{ store: StoreView }> {
  admin(caller, 'store');
  const name = nameOf(fieldOf(body, 'name'));
  const description = descriptionOf(fieldOf(body, 'description'));
  const db = deps.db();
  for (let tries = 1; ; tries += 1) {
    const row: StoreRow = { id: newId(), owner: caller.owner, name, slug: await freeSlug(db, caller.owner, name), description, createdAt: deps.now(), createdBy: caller.session.userId };
    try {
      await insertStore(db, row);
      log.info({ owner: caller.owner, store: row.id, by: caller.session.userId }, 'memory: an admin added a collection');
      return await viewOf(db, caller.owner, row);
    } catch (err) {
      if (!isUniqueViolation(err) || tries >= SLUG_TRIES) throw err;
    }
  }
}

function changeOf(body: unknown): StoreChange {
  const change: StoreChange = {};
  if (isRecord(body) && Object.hasOwn(body, 'name')) change.name = nameOf(body.name);
  if (isRecord(body) && Object.hasOwn(body, 'description')) change.description = descriptionOf(body.description);
  if (isRecord(body) && Object.hasOwn(body, 'slug')) change.slug = slugOf(body.slug);
  return change;
}

export async function updateStore(deps: MemoryDeps, caller: Caller, raw: string, body: unknown): Promise<{ store: StoreView }> {
  admin(caller, 'store');
  const change = changeOf(body);
  const db = deps.db();
  const id = await ownedStore(db, caller, raw);
  try {
    const row = await changeStore(db, caller.owner, id, change);
    if (row === null) throw noStore();
    log.info({ owner: caller.owner, store: id, fields: Object.keys(change), by: caller.session.userId }, 'memory: an admin changed a collection');
    return await viewOf(db, caller.owner, row);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ApiError('Another collection of this organization already has that slug.', 409);
    throw err;
  }
}

export async function deleteStore(deps: MemoryDeps, caller: Caller, raw: string): Promise<{ deleted: true }> {
  admin(caller, 'store');
  const db = deps.db();
  const id = await ownedStore(db, caller, raw);
  if ((await memoryAgent(db, caller.owner, id)) !== null) throw new ApiError("This is an agent's own memory, so it goes only once the agent is deleted.", 409);
  if (!(await removeStore(db, caller.owner, id))) throw noStore();
  log.info({ owner: caller.owner, store: id, by: caller.session.userId }, 'memory: an admin deleted a collection');
  return { deleted: true };
}

function policyOf(raw: unknown): ConnectorPolicy {
  if (raw === undefined || raw === null) return {};
  try {
    return connectorPolicyOf(raw);
  } catch {
    throw new ApiError('Invalid policy. Use allow, ask or deny for read, write, or a command in tools.', 400);
  }
}

const full = (): ApiError => new ApiError(`This agent already has ${String(STORES_PER_AGENT_MAX)} collections besides its own, the most an agent can have. Take one away from it first.`, 409);

const ownAccess = (): ApiError => new ApiError("This is the agent's own memory: it always keeps it, with full access.", 409);

export async function giveStore(deps: MemoryDeps, caller: Caller, rawStore: string, rawAgent: string, body: unknown): Promise<{ store: StoreView }> {
  admin(caller, 'store');
  const policy = JSON.stringify(policyOf(fieldOf(body, 'policy')));
  const agent = agentId(rawAgent);
  const db = deps.db();
  const row = await heldStore(db, caller, rawStore);
  if (row.id === agent) throw ownAccess();
  const done = await db.transaction(async (tx) => {
    if (!(await lockedAgent(tx, caller.owner, agent))) throw noAgent();
    return assignStore(tx, { store: row.id, agent, policy, at: deps.now(), by: caller.session.userId }, STORES_PER_AGENT_MAX);
  });
  if (done === 'full') throw full();
  log.info({ owner: caller.owner, store: row.id, agent, done, by: caller.session.userId }, 'memory: an admin gave a collection to an agent');
  return viewOf(db, caller.owner, row);
}

export async function takeStore(deps: MemoryDeps, caller: Caller, rawStore: string, rawAgent: string): Promise<{ store: StoreView }> {
  admin(caller, 'store');
  const agent = agentId(rawAgent);
  const db = deps.db();
  const row = await heldStore(db, caller, rawStore);
  if ((await memoryAgent(db, caller.owner, agent)) === null) throw noAgent();
  if (row.id === agent) throw ownAccess();
  if (await unassignStore(db, row.id, agent)) log.info({ owner: caller.owner, store: row.id, agent, by: caller.session.userId }, 'memory: an admin took a collection from an agent');
  return viewOf(db, caller.owner, row);
}
