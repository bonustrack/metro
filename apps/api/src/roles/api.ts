import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { failureText } from '@metro-labs/connectors/db/errors';
import { callerOf } from '../server-route.js';
import { grantItem, itemGrantsOf, itemOf, ungrantItem } from './grants.js';
import { changeRole, createRole, listOrgRoles, removeRole, setRoleMember, type Caller, type RolesApiDeps } from './roles.js';

export type { RolesApiDeps } from './roles.js';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const ROLE = `(role_${ULID})`;
const MEMBER = `(om_${ULID})`;
const SUBJECT = `((?:role|om)_${ULID})`;
const ITEM = '(connector|skill|memory|machine)/([A-Za-z0-9_-]{11})';
const BODY_MAX = 64 * 1024;

type Handler = (deps: RolesApiDeps, caller: Caller, params: string[], body: () => Promise<unknown>) => Promise<unknown>;

interface Route {
  path: RegExp;
  methods: Partial<Record<string, Handler>>;
}

const GATEWAY = itemOf('gateway', '');

const ROUTES: Route[] = [
  {
    path: /^\/api\/roles\/?$/,
    methods: {
      GET: (deps, caller) => listOrgRoles(deps, caller),
      POST: async (deps, caller, _params, body) => createRole(deps, caller, await body()),
    },
  },
  {
    path: new RegExp(`^/api/roles/${ROLE}$`),
    methods: {
      PATCH: async (deps, caller, [id = ''], body) => changeRole(deps, caller, id, await body()),
      DELETE: (deps, caller, [id = '']) => removeRole(deps, caller, id),
    },
  },
  {
    path: new RegExp(`^/api/roles/${ROLE}/members/${MEMBER}$`),
    methods: {
      PUT: (deps, caller, [id = '', member = '']) => setRoleMember(deps, caller, id, member, true),
      DELETE: (deps, caller, [id = '', member = '']) => setRoleMember(deps, caller, id, member, false),
    },
  },
  {
    path: /^\/api\/grants\/gateway$/,
    methods: { GET: (deps, caller) => itemGrantsOf(deps, caller, GATEWAY) },
  },
  {
    path: new RegExp(`^/api/grants/gateway/${SUBJECT}$`),
    methods: {
      PUT: async (deps, caller, [subject = ''], body) => grantItem(deps, caller, GATEWAY, subject, await body()),
      DELETE: (deps, caller, [subject = '']) => ungrantItem(deps, caller, GATEWAY, subject),
    },
  },
  {
    path: new RegExp(`^/api/grants/${ITEM}$`),
    methods: { GET: (deps, caller, [kind = '', id = '']) => itemGrantsOf(deps, caller, itemOf(kind, id)) },
  },
  {
    path: new RegExp(`^/api/grants/${ITEM}/${SUBJECT}$`),
    methods: {
      PUT: async (deps, caller, [kind = '', id = '', subject = ''], body) => grantItem(deps, caller, itemOf(kind, id), subject, await body()),
      DELETE: (deps, caller, [kind = '', id = '', subject = '']) => ungrantItem(deps, caller, itemOf(kind, id), subject),
    },
  },
];

async function answer(req: IncomingMessage, deps: RolesApiDeps, handler: Handler, params: string[]): Promise<unknown> {
  const caller = await callerOf(req, deps.keys);
  return handler(deps, caller, params, () => readJsonBody(req, BODY_MAX));
}

export function handleRolesApiRequest(req: IncomingMessage, res: ServerResponse, deps: RolesApiDeps): boolean {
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
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'roles');
    });
  return true;
}
