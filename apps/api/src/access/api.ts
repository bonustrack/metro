import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { readJsonBody } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import { handleTable, type TableRoute } from '../server-route.js';
import { answerOwnApproval, ownApprovals } from './approvals.js';
import { dropMemberKey, dropOwnKey, memberKeys, newOwnKey, ownAccess, type AccessDeps } from './keys.js';

export interface AccessApiDeps extends AccessDeps {
  keys: KeySource;
}

const MEMBER = '([A-Za-z0-9_]{6,80})';
const ITEM = '([^/]+)';
const BODY_MAX = 16 * 1024;

const body = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, BODY_MAX);

const keyId = (raw: string): string => {
  const id = parseId(raw);
  if (id === null) throw new ApiError('no such key', 404);
  return id;
};

const ROUTES: TableRoute<AccessApiDeps>[] = [
  { path: /^\/api\/access\/?$/, methods: { GET: (deps, caller) => ownAccess(deps, caller) } },
  { path: /^\/api\/access\/keys\/?$/, methods: { POST: async (deps, caller, _params, req) => newOwnKey(deps, caller, await body(req)) }, created: true },
  { path: new RegExp(`^/api/access/keys/${ITEM}$`), methods: { DELETE: (deps, caller, [id = '']) => dropOwnKey(deps, caller, keyId(id)) } },
  { path: /^\/api\/access\/approvals\/?$/, methods: { GET: (deps, caller) => ownApprovals(deps, caller) } },
  { path: new RegExp(`^/api/access/approvals/${ITEM}$`), methods: { POST: async (deps, caller, [id = ''], req) => answerOwnApproval(deps, caller, id, await body(req)) } },
  { path: new RegExp(`^/api/organization/members/${MEMBER}/keys/?$`), methods: { GET: (deps, caller, [member = '']) => memberKeys(deps, caller, member) } },
  { path: new RegExp(`^/api/organization/members/${MEMBER}/keys/${ITEM}$`), methods: { DELETE: (deps, caller, [member = '', id = '']) => dropMemberKey(deps, caller, member, keyId(id)) } },
];

export function handleAccessApiRequest(req: IncomingMessage, res: ServerResponse, deps: AccessApiDeps): boolean {
  return handleTable(req, res, deps, ROUTES, { label: 'access' });
}
