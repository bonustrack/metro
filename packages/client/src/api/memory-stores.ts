import { filled, isRecord, recordOf, str } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { JSON_HEADERS, NotFoundError } from './client.js';
import { noteCalls, toNoteList, type NoteCalls, type NoteList } from './agent-memory.js';
import { orgCall } from './org-connectors.js';
import { policyOf, type ToolPolicy } from './policy.js';

export type StoreAgentKind = 'box' | 'remote';

export interface StoreAgent {
  agent: string;
  name: string | null;
  kind: StoreAgentKind;
  policy: ToolPolicy;
  own: boolean;
}

export interface MemoryStore {
  id: string;
  name: string;
  slug: string;
  description: string;
  notes: number;
  bytes: number;
  createdAt: number | null;
  createdBy: string | null;
  ownAgent: string | null;
  agents: StoreAgent[];
}

export interface NewMemoryStore {
  name: string;
  description: string;
}

export interface MemoryStoreChange {
  name?: string;
  description?: string;
  slug?: string;
}

export const STORE_NAME_MAX = 64;
export const STORE_DESCRIPTION_MAX = 500;
export const STORES_PER_AGENT = 8;

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const storesBase = (): string => `${builtInDaemon()}/api/memory/stores`;
const storeBase = (id: string): string => `${storesBase()}/${id}`;
const json = (body: unknown): { headers: Record<string, string>; body: string } => ({ headers: { ...JSON_HEADERS }, body: JSON.stringify(body) });

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

function timeOf(value: unknown): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : value;
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : null;
}

export const collectionPath = (slug: string): string => `/memories/collections/${slug}/`;

function toStoreAgent(value: unknown): StoreAgent | null {
  if (!isRecord(value) || typeof value.agent !== 'string' || value.agent === '') return null;
  return { agent: value.agent, name: filled(value.name), kind: value.kind === 'remote' ? 'remote' : 'box', policy: policyOf(value.policy), own: value.own === true };
}

export function toMemoryStore(value: unknown): MemoryStore | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '' || typeof value.name !== 'string' || typeof value.slug !== 'string' || value.slug === '') return null;
  const agents = Array.isArray(value.agents) ? value.agents.map(toStoreAgent).filter((agent): agent is StoreAgent => agent !== null) : [];
  return {
    id: value.id,
    name: value.name,
    slug: value.slug,
    description: str(value.description),
    notes: count(value.notes),
    bytes: count(value.bytes),
    createdAt: timeOf(value.createdAt),
    createdBy: filled(value.createdBy),
    ownAgent: filled(value.ownAgent),
    agents,
  };
}

function oneStore(body: unknown): MemoryStore {
  const store = toMemoryStore(recordOf(body).store);
  if (store === null) throw unexpected();
  return store;
}

export function toMemoryStores(body: unknown): MemoryStore[] {
  if (!isRecord(body) || !Array.isArray(body.stores)) throw unexpected();
  return body.stores.map(toMemoryStore).filter((store): store is MemoryStore => store !== null);
}

export async function fetchMemoryStores(): Promise<MemoryStore[] | null> {
  try {
    return toMemoryStores(await orgCall({ method: 'GET', base: storesBase() }));
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export async function createMemoryStore(input: NewMemoryStore): Promise<MemoryStore> {
  const description = input.description.trim();
  return oneStore(await orgCall({ method: 'POST', base: storesBase(), ...json({ name: input.name.trim(), ...(description === '' ? {} : { description }) }) }));
}

export const changeMemoryStore = async (id: string, change: MemoryStoreChange): Promise<MemoryStore> => oneStore(await orgCall({ method: 'PATCH', base: storeBase(id), ...json(change) }));

export async function deleteMemoryStore(id: string): Promise<void> {
  const body = await orgCall({ method: 'DELETE', base: storeBase(id) });
  if (recordOf(body).deleted !== true) throw unexpected();
}

export const giveMemoryStore = async (id: string, agent: string, policy?: ToolPolicy): Promise<MemoryStore> =>
  oneStore(await orgCall({ method: 'PUT', base: storeBase(id), path: `/agents/${agent}`, ...json(policy === undefined ? {} : { policy }) }));

export const takeMemoryStore = async (id: string, agent: string): Promise<MemoryStore> => oneStore(await orgCall({ method: 'DELETE', base: storeBase(id), path: `/agents/${agent}` }));

const storeNotesBase = (id: string): string => `${storeBase(id)}/notes`;

export const fetchStoreNotes = async (id: string): Promise<NoteList> => toNoteList(await orgCall({ method: 'GET', base: storeNotesBase(id) }));

export const storeNotes = (id: string): NoteCalls => noteCalls(storeNotesBase(id));

export const storesOf = (stores: readonly MemoryStore[], agent: string): MemoryStore[] => stores.filter((store) => store.agents.some((row) => row.agent === agent && !row.own));
