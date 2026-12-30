import { log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { blockItem, memberItems, unblockItem, type MemberItem } from '../db/blocks.js';
import type { Database } from '../db/client.js';
import { deleteGrant, FULL_ACCESS, memberReach, putGrant, type GrantItem } from '../db/grants.js';
import { memberRole } from '../db/roles.js';
import { checkedItem, withPolicy } from './grants.js';
import { admin, type Caller, type RolesApiDeps } from './roles.js';

interface MemberAccess {
  items: MemberItem[];
}

async function checkedMember(db: Database, owner: string, member: string): Promise<'admin' | 'member'> {
  const role = await memberRole(db, owner, member);
  if (role === null) throw new ApiError('no such member', 404);
  return role;
}

export async function memberAccess(deps: RolesApiDeps, caller: Caller, member: string): Promise<MemberAccess> {
  admin(caller, 'see or change what a member can use');
  const db = deps.db();
  await checkedMember(db, caller.owner, member);
  return { items: await memberItems(db, caller.owner, member) };
}

function wantedOf(body: unknown): boolean {
  if (isRecord(body) && typeof body.on === 'boolean') return body.on;
  throw new ApiError('Say whether it is on: {"on": true} or {"on": false}.', 400);
}

export async function setMemberItem(deps: RolesApiDeps, caller: Caller, member: string, item: GrantItem, body: unknown): Promise<MemberAccess> {
  const db = await checkedItem(deps, caller, item);
  if ((await checkedMember(db, caller.owner, member)) === 'admin') throw new ApiError('An admin can always use everything.', 400);
  const on = wantedOf(body);
  const { owner } = caller;
  const by = caller.session.userId;
  const subject = { kind: 'member' as const, id: member };
  await db.transaction(async (tx) => {
    const reach = await memberReach(tx, owner, item, member);
    if (on) {
      await unblockItem(tx, owner, item, member);
      if (!reach.own && !reach.roles) await putGrant(tx, { owner, item, subject, policy: withPolicy(item) ? FULL_ACCESS : null, by, now: deps.now() });
      return;
    }
    if (reach.roles || reach.ruled) await blockItem(tx, { owner, item, member, by, now: deps.now() });
    else await deleteGrant(tx, owner, item, subject);
  });
  log.info({ owner, item: item.kind, on, by }, 'roles: access of one member changed');
  return { items: await memberItems(db, owner, member) };
}
