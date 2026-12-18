import type { IncomingMessage, ServerResponse } from 'node:http';
import { log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session, KeySource } from '@metro-labs/http/user-token';
import type { DeletionRow } from './db/servers.js';
import { handleServerRoute } from './server-route.js';
import type { MachineGate } from './roles/machine.js';

const PATH_RE = /^\/api\/servers\/([^/]+)\/deletion\/?$/;

export interface DeletionCore {
  remove: (owner: string, id: string) => Promise<unknown>;
}

export interface DeletionApiDeps extends DeletionCore {
  lookup: (owner: string, id: string) => Promise<DeletionRow>;
  keys: KeySource;
  gate: MachineGate;
}

const labelOf = (row: DeletionRow): string => row.name ?? row.host ?? row.id;

export const deletionView = (row: DeletionRow): Record<string, unknown> => ({ deletable: true, name: labelOf(row), host: row.host });

function checkName(body: unknown, row: DeletionRow): void {
  const typed = isRecord(body) && typeof body.name === 'string' ? body.name.trim() : '';
  if (typed !== labelOf(row)) throw new ApiError(`type the name of the server, ${labelOf(row)}, to delete it`, 400);
}

export async function confirmDeletion(deps: DeletionCore, row: DeletionRow, body: unknown, by: string): Promise<{ deleted: true; name: string }> {
  checkName(body, row);
  const { owner, id, host } = row;
  await deps.remove(owner, id);
  log.info({ by, owner, agent: id, host }, 'deletion: the agent left the list');
  return { deleted: true, name: labelOf(row) };
}

async function remove(deps: DeletionApiDeps, session: Session, owner: string, id: string, body: unknown): Promise<unknown> {
  if (session.role !== 'admin') throw new ApiError('deleting a server needs the admin role in your organization', 403);
  return confirmDeletion(deps, await deps.lookup(owner, id), body, session.userId);
}

export function handleDeletionApiRequest(req: IncomingMessage, res: ServerResponse, deps: DeletionApiDeps): boolean {
  return handleServerRoute(req, res, {
    path: PATH_RE,
    label: 'deletion-api',
    keys: deps.keys,
    gate: deps.gate,
    read: async (owner, id) => deletionView(await deps.lookup(owner, id)),
    write: (session, owner, id, body) => remove(deps, session, owner, id, body),
  });
}
