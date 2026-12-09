import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import type { Database } from '@metro-labs/connectors/db/database';
import { agentSpace, memoryAgent, storeSpace, type MemorySpace } from '@metro-labs/connectors/db/memory';
import { storeOf } from '@metro-labs/connectors/db/memory-stores';
import { noNote, noStore } from '@metro-labs/connectors/memory-model';
import { accessOf, mayStore } from '../roles/access.js';

export interface Caller {
  session: Session;
  owner: string;
}

export interface Place {
  kind: MemorySpace['kind'];
  find: (db: Database) => Promise<MemorySpace>;
}

const CHANGES: Record<MemorySpace['kind'], string> = { agent: "an agent's memory", store: 'a memory collection' };

export function admin(caller: Caller, kind: MemorySpace['kind'] = 'agent'): void {
  if (caller.session.role !== 'admin') throw new ApiError(`Only an admin of the organization can change ${CHANGES[kind]}.`, 403);
}

export const noAgent = (): ApiError => new ApiError('no such agent', 404);

export function noteId(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw noNote();
  return id;
}

export function agentId(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw noAgent();
  return id;
}

export function storeId(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw noStore();
  return id;
}

async function shared(db: Database, caller: Caller, store: string): Promise<void> {
  if (!mayStore(await accessOf(db, caller.session), store)) throw noStore();
}

export async function ownedAgent(db: Database, caller: Caller, raw: string): Promise<string> {
  const agent = agentId(raw);
  if ((await memoryAgent(db, caller.owner, agent)) === null) throw noAgent();
  await shared(db, caller, agent);
  return agent;
}

export async function ownedStore(db: Database, caller: Caller, raw: string): Promise<string> {
  const store = storeId(raw);
  if ((await storeOf(db, caller.owner, store)) === null) throw noStore();
  await shared(db, caller, store);
  return store;
}

export const agentPlace = (caller: Caller, raw: string): Place => ({ kind: 'agent', find: async (db) => agentSpace(await ownedAgent(db, caller, raw)) });

export const storePlace = (caller: Caller, raw: string): Place => ({ kind: 'store', find: async (db) => storeSpace(await ownedStore(db, caller, raw)) });

export function revisionField(value: unknown, what = 'revision'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new ApiError(`${what} must be a revision number.`, 400);
  return value;
}

export function textField(value: unknown, what = 'text'): string {
  if (typeof value !== 'string') throw new ApiError(`${what} must be text.`, 400);
  return value;
}
