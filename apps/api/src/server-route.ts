import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { bearerSession, type Session, type KeySource } from '@metro-labs/http/user-token';
import { failureText } from '@metro-labs/connectors/db/errors';
import type { MachineGate } from './roles/machine.js';

export const ID = '([A-Za-z0-9_-]{11})';

export interface Caller {
  session: Session;
  owner: string;
}

interface ServerRoute {
  path: RegExp;
  label: string;
  keys: KeySource;
  gate: MachineGate;
  read: (owner: string, id: string) => Promise<unknown>;
  write: (session: Session, owner: string, id: string, body: unknown) => Promise<unknown>;
  refused?: (id: string, err: unknown) => void;
}

export async function callerOf(req: IncomingMessage, keys: KeySource): Promise<Caller> {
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

type TableHandler<D> = (deps: D, caller: Caller, params: string[], req: IncomingMessage) => Promise<unknown>;

export interface TableRoute<D> {
  path: RegExp;
  methods: Partial<Record<string, TableHandler<D>>>;
  created?: boolean;
}

interface TableOptions<D> {
  label: string;
  plainErrors?: boolean;
  send?: (req: IncomingMessage, res: ServerResponse, result: unknown) => boolean;
  done?: (deps: D, caller: Caller, req: IncomingMessage) => void;
}

async function answerTable<D extends { keys: KeySource }>(req: IncomingMessage, deps: D, handler: TableHandler<D>, params: string[], done: TableOptions<D>['done']): Promise<unknown> {
  const caller = await callerOf(req, deps.keys);
  const result = await handler(deps, caller, params, req);
  done?.(deps, caller, req);
  return result;
}

export function handleTable<D extends { keys: KeySource }>(req: IncomingMessage, res: ServerResponse, deps: D, routes: readonly TableRoute<D>[], options: TableOptions<D>): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const route = routes.find((r) => r.path.test(path));
  if (route === undefined) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  const handler = route.methods[req.method ?? ''];
  if (handler === undefined) {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  const params = route.path.exec(path)?.slice(1) ?? [];
  answerTable(req, deps, handler, params, options.done)
    .then((result) => {
      if (options.send?.(req, res, result) !== true) sendJson(req, res, route.created === true ? 201 : 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, options.plainErrors === true || err instanceof ApiError ? err : new Error(failureText(err)), options.label);
    });
  return true;
}
