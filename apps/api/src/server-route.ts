import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { bearerSession, type Session, type KeySource } from '@metro-labs/http/user-token';
import type { MachineGate } from './roles/machine.js';

interface ServerRoute {
  path: RegExp;
  label: string;
  keys: KeySource;
  gate: MachineGate;
  read: (owner: string, id: string) => Promise<unknown>;
  write: (session: Session, owner: string, id: string, body: unknown) => Promise<unknown>;
  refused?: (id: string, err: unknown) => void;
}

export async function callerOf(req: IncomingMessage, keys: KeySource): Promise<{ session: Session; owner: string }> {
  const session = await bearerSession(req, keys);
  const owner = session?.organization ?? null;
  if (session === null || owner === null) throw new ApiError('unauthorized', 401);
  return { session, owner };
}

async function answer(req: IncomingMessage, res: ServerResponse, route: ServerRoute, id: string): Promise<void> {
  const { session, owner } = await callerOf(req, route.keys);
  await route.gate(session, id);
  const body = req.method === 'GET' ? await route.read(owner, id) : await route.write(session, owner, id, await readJsonBody(req));
  sendJson(req, res, 200, body);
}

export function handleServerRoute(req: IncomingMessage, res: ServerResponse, route: ServerRoute): boolean {
  const match = route.path.exec((req.url ?? '').split('?')[0] ?? '');
  if (match === null) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  const id = parseId(match[1] ?? '');
  if (id === null) {
    sendJson(req, res, 404, { error: 'no such server' });
    return true;
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  answer(req, res, route, id).catch((err: unknown) => {
    route.refused?.(id, err);
    apiFailure(req, res, err, route.label);
  });
  return true;
}
