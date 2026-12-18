import { isRecord, str, unexpected } from '../read.js';
import { call } from './client.js';
import { builtInDaemon } from '../auth/daemon.js';

interface DeletionOwner {
  id: string;
  name: string | null;
}

export interface Deletable {
  deletable: true;
  name: string;
  owner: DeletionOwner | null;
}

export type DeletionView = { deletable: false; reason: string } | Deletable;

export type DeletionScope = 'organization' | 'admin';

const deletionUrl = (serverId: string, scope: DeletionScope): string => `${builtInDaemon()}/api/${scope === 'admin' ? 'admin/' : ''}servers/${serverId}/deletion`;

const toOwner = (body: Record<string, unknown>): DeletionOwner | null =>
  typeof body.owner === 'string' && body.owner !== '' ? { id: body.owner, name: typeof body.organizationName === 'string' ? body.organizationName : null } : null;

export function toDeletionView(body: unknown): DeletionView {
  if (!isRecord(body)) throw unexpected();
  if (body.deletable !== true) return { deletable: false, reason: str(body.reason) };
  const name = str(body.name);
  if (name === '') throw unexpected();
  return { deletable: true, name, owner: toOwner(body) };
}

export async function fetchDeletion(serverId: string, scope: DeletionScope): Promise<DeletionView> {
  return toDeletionView(await call({ method: 'GET', base: deletionUrl(serverId, scope) }));
}

export async function deleteServer(serverId: string, view: Deletable, scope: DeletionScope): Promise<void> {
  await call({ method: 'POST', base: deletionUrl(serverId, scope), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: view.name }) });
}

const ownerLine = (owner: DeletionOwner): string => `It belongs to the organization ${owner.name === null ? owner.id : `${owner.name} (${owner.id})`}.`;

export function deletionLines(view: Deletable): string[] {
  const whose = view.owner === null ? [] : [ownerLine(view.owner)];
  const list = view.owner === null ? 'your agent list' : 'the agent list of that organization';
  return [...whose, 'Only the agent entry is removed.', `${view.name} leaves ${list}. The machine where it is hosted keeps running.`];
}
