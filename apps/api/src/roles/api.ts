import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody } from '@metro-labs/http/api-http';
import { handleTable, type TableRoute } from '../server-route.js';
import { grantItem, itemGrantsOf, itemOf, ungrantItem } from './grants.js';
import { memberAccess, setMemberItem } from './member-items.js';
import { changeRole, createRole, listOrgRoles, removeRole, setRoleMember, type RolesApiDeps } from './roles.js';

export type { RolesApiDeps } from './roles.js';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const ROLE = `(role_${ULID})`;
const MEMBER = `(om_${ULID})`;
const SUBJECT = `((?:role|om)_${ULID})`;
const ITEM = '(connector|skill|memory|machine|agent)/([A-Za-z0-9_-]{11})';
const BODY_MAX = 64 * 1024;

const body = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, BODY_MAX);

const GATEWAY = itemOf('gateway', '');

const ROUTES: TableRoute<RolesApiDeps>[] = [
  {
    path: /^\/api\/roles\/?$/,
    methods: {
      GET: (deps, caller) => listOrgRoles(deps, caller),
      POST: async (deps, caller, _params, req) => createRole(deps, caller, await body(req)),
    },
  },
  {
    path: new RegExp(`^/api/roles/${ROLE}$`),
    methods: {
      PATCH: async (deps, caller, [id = ''], req) => changeRole(deps, caller, id, await body(req)),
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
    path: new RegExp(`^/api/grants/members/${MEMBER}$`),
    methods: { GET: (deps, caller, [member = '']) => memberAccess(deps, caller, member) },
  },
  {
    path: new RegExp(`^/api/grants/members/${MEMBER}/gateway$`),
    methods: { PUT: async (deps, caller, [member = ''], req) => setMemberItem(deps, caller, member, GATEWAY, await body(req)) },
  },
  {
    path: new RegExp(`^/api/grants/members/${MEMBER}/${ITEM}$`),
    methods: { PUT: async (deps, caller, [member = '', kind = '', id = ''], req) => setMemberItem(deps, caller, member, itemOf(kind, id), await body(req)) },
  },
  {
    path: /^\/api\/grants\/gateway$/,
    methods: { GET: (deps, caller) => itemGrantsOf(deps, caller, GATEWAY) },
  },
  {
    path: new RegExp(`^/api/grants/gateway/${SUBJECT}$`),
    methods: {
      PUT: async (deps, caller, [subject = ''], req) => grantItem(deps, caller, GATEWAY, subject, await body(req)),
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
      PUT: async (deps, caller, [kind = '', id = '', subject = ''], req) => grantItem(deps, caller, itemOf(kind, id), subject, await body(req)),
      DELETE: (deps, caller, [kind = '', id = '', subject = '']) => ungrantItem(deps, caller, itemOf(kind, id), subject),
    },
  },
];

export function handleRolesApiRequest(req: IncomingMessage, res: ServerResponse, deps: RolesApiDeps): boolean {
  return handleTable(req, res, deps, ROUTES, { label: 'roles' });
}
