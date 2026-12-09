import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import { failureText } from '@metro-labs/connectors/db/errors';
import { callerOf } from '../server-route.js';
import type { Caller } from '../roles/roles.js';
import { answerOwnApproval, ownApprovals } from './approvals.js';
import { dropMemberKey, dropOwnKey, memberKeys, newOwnKey, ownAccess, type AccessDeps } from './keys.js';

export interface AccessApiDeps extends AccessDeps {
  keys: KeySource;
}

const MEMBER = '([A-Za-z0-9_]{6,80})';
const ITEM = '([^/]+)';
const BODY_MAX = 16 * 1024;

type Handler = (deps: AccessApiDeps, caller: Caller, params: string[], body: () => Promise<unknown>) => Promise<unknown>;

interface Route {
  path: RegExp;
  methods: Partial<Record<string, Handler>>;
  created?: boolean;
}

const keyId = (raw: string): string => {
  const id = parseId(raw);
  if (id === null) throw new ApiError('no such key', 404);
  return id;
};

const ROUTES: Route[] = [
  { path: /^\/api\/access\/?$/, methods: { GET: (deps, caller) => ownAccess(deps, caller) } },
  { path: /^\/api\/access\/keys\/?$/, methods: { POST: async (deps, caller, _params, body) => newOwnKey(deps, caller, await body()) }, created: true },
  { path: new RegExp(`^/api/access/keys/${ITEM}$`), methods: { DELETE: (deps, caller, [id = '']) => dropOwnKey(deps, caller, keyId(id)) } },
  { path: /^\/api\/access\/approvals\/?$/, methods: { GET: (deps, caller) => ownApprovals(deps, caller) } },
  { path: new RegExp(`^/api/access/approvals/${ITEM}$`), methods: { POST: async (deps, caller, [id = ''], body) => answerOwnApproval(deps, caller, id, await body()) } },
  { path: new RegExp(`^/api/organization/members/${MEMBER}/keys/?$`), methods: { GET: (deps, caller, [member = '']) => memberKeys(deps, caller, member) } },
  { path: new RegExp(`^/api/organization/members/${MEMBER}/keys/${ITEM}$`), methods: { DELETE: (deps, caller, [member = '', id = '']) => dropMemberKey(deps, caller, member, keyId(id)) } },
];

async function answer(req: IncomingMessage, deps: AccessApiDeps, handler: Handler, params: string[]): Promise<unknown> {
  const caller = await callerOf(req, deps.keys);
  return handler(deps, caller, params, () => readJsonBody(req, BODY_MAX));
}

export function handleAccessApiRequest(req: IncomingMessage, res: ServerResponse, deps: AccessApiDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const route = ROUTES.find((r) => r.path.test(path));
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
  answer(req, deps, handler, params)
    .then((result) => {
      sendJson(req, res, route.created === true ? 201 : 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'access');
    });
  return true;
}
