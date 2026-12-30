import { log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { connectorPolicyOf, type ConnectorPolicy } from '@metro-labs/http/connector-policy';
import type { Database } from '../db/client.js';
import { deleteGrant, itemIn, listGrants, putGrant, type GrantItem, type GrantRow, type GrantSubject } from '../db/grants.js';
import { blockedFrom, unblockItem } from '../db/blocks.js';
import { membershipIn, roleIn } from '../db/roles.js';
import { admin, type Caller, type RolesApiDeps } from './roles.js';

const ROLE_PREFIX = 'role_';
const BROKEN: ConnectorPolicy = { read: 'deny', write: 'deny' };

const NOT_FOUND: Record<GrantItem['kind'], string> = {
  connector: 'no such connector',
  skill: 'no such skill',
  memory: 'no such memory collection',
  machine: 'no such machine',
  agent: 'no such agent',
  gateway: 'no such gateway',
};

export interface GrantView {
  subject: GrantSubject;
  policy: ConnectorPolicy | null;
  createdAt: number;
}

export const itemOf = (kind: string, id: string): GrantItem => (kind === 'connector' || kind === 'skill' || kind === 'memory' || kind === 'machine' || kind === 'agent' ? { kind, id } : { kind: 'gateway' });

export const withPolicy = (item: GrantItem): boolean => item.kind === 'connector' || item.kind === 'memory';

function storedPolicy(text: string): ConnectorPolicy {
  try {
    return connectorPolicyOf(JSON.parse(text));
  } catch {
    return BROKEN;
  }
}

const view = (row: GrantRow): GrantView => ({ subject: row.subject, policy: row.policy === null ? null : storedPolicy(row.policy), createdAt: row.createdAt });

function policyText(item: GrantItem, body: unknown): string | null {
  if (!withPolicy(item)) return null;
  const raw = isRecord(body) && Object.hasOwn(body, 'policy') ? body.policy : {};
  try {
    return JSON.stringify(connectorPolicyOf(raw));
  } catch {
    throw new ApiError('Invalid policy. Use allow, ask or deny for read, write, or a tool in tools.', 400);
  }
}

export async function checkedItem(deps: RolesApiDeps, caller: Caller, item: GrantItem): Promise<Database> {
  admin(caller, 'see or change who can use it');
  const db = deps.db();
  if (!(await itemIn(db, caller.owner, item))) throw new ApiError(NOT_FOUND[item.kind], 404);
  return db;
}

async function subjectOf(db: Database, owner: string, raw: string): Promise<GrantSubject> {
  if (raw.startsWith(ROLE_PREFIX)) {
    if ((await roleIn(db, owner, raw)) === null) throw new ApiError('no such role', 404);
    return { kind: 'role', id: raw };
  }
  if (!(await membershipIn(db, owner, raw))) throw new ApiError('no such member', 404);
  return { kind: 'member', id: raw };
}

interface ItemAccess {
  grants: GrantView[];
  blocked: string[];
}

async function listed(db: Database, owner: string, item: GrantItem): Promise<ItemAccess> {
  const [grants, blocked] = await Promise.all([listGrants(db, owner, item), blockedFrom(db, owner, item)]);
  return { grants: grants.map(view), blocked };
}

export async function itemGrantsOf(deps: RolesApiDeps, caller: Caller, item: GrantItem): Promise<ItemAccess> {
  return listed(await checkedItem(deps, caller, item), caller.owner, item);
}

export async function grantItem(deps: RolesApiDeps, caller: Caller, item: GrantItem, rawSubject: string, body: unknown): Promise<ItemAccess> {
  const db = await checkedItem(deps, caller, item);
  const subject = await subjectOf(db, caller.owner, rawSubject);
  const policy = policyText(item, body);
  await db.transaction(async (tx) => {
    if (subject.kind === 'member') await unblockItem(tx, caller.owner, item, subject.id);
    await putGrant(tx, { owner: caller.owner, item, subject, policy, by: caller.session.userId, now: deps.now() });
  });
  log.info({ owner: caller.owner, item: item.kind, subject: subject.kind, by: caller.session.userId }, 'roles: access granted');
  return listed(db, caller.owner, item);
}

export async function ungrantItem(deps: RolesApiDeps, caller: Caller, item: GrantItem, rawSubject: string): Promise<ItemAccess> {
  const db = await checkedItem(deps, caller, item);
  const subject = await subjectOf(db, caller.owner, rawSubject);
  await deleteGrant(db, caller.owner, item, subject);
  log.info({ owner: caller.owner, item: item.kind, subject: subject.kind, by: caller.session.userId }, 'roles: access removed');
  return listed(db, caller.owner, item);
}
