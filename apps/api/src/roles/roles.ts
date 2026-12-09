import { log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import type { KeySource, Session } from '@metro-labs/http/user-token';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import type { Database } from '../db/client.js';
import {
  addRoleMember,
  deleteRole,
  ensureEveryone,
  EVERYONE,
  insertRole,
  listRoles,
  membershipIn,
  ownRoleCount,
  removeRoleMember,
  renameRole,
  roleIn,
  ROLES_MAX,
  type RoleRow,
} from '../db/roles.js';

const NAME_MAX = 64;
const CONTROL = /\p{Cc}/gu;

export interface RolesApiDeps {
  keys: KeySource;
  db: () => Database;
  now: () => number;
}

export interface Caller {
  session: Session;
  owner: string;
}

export function admin(caller: Caller, what: string): void {
  if (caller.session.role !== 'admin') throw new ApiError(`Only an admin of the organization can ${what}.`, 403);
}

const taken = (name: string): ApiError => new ApiError(`A role named "${name}" already exists.`, 409);

function roleName(body: unknown): string {
  const name = isRecord(body) && typeof body.name === 'string' ? body.name.replace(CONTROL, ' ').trim() : '';
  if (name === '' || name.length > NAME_MAX) throw new ApiError(`Give the role a name of ${String(NAME_MAX)} characters at most.`, 400);
  if (name.toLowerCase() === EVERYONE.toLowerCase()) throw taken(name);
  return name;
}

async function found(db: Database, owner: string, id: string): Promise<RoleRow> {
  const role = await roleIn(db, owner, id);
  if (role === null) throw new ApiError('no such role', 404);
  return role;
}

async function editable(db: Database, owner: string, id: string): Promise<RoleRow> {
  const role = await found(db, owner, id);
  if (role.builtin !== null) throw new ApiError('Everyone always holds every member, and cannot be renamed or deleted.', 400);
  return role;
}

async function named<T>(name: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err)) throw taken(name);
    throw err;
  }
}

export async function listOrgRoles(deps: RolesApiDeps, caller: Caller): Promise<{ roles: RoleRow[] }> {
  const db = deps.db();
  await ensureEveryone(db, caller.owner, deps.now());
  return { roles: await listRoles(db, caller.owner) };
}

export async function createRole(deps: RolesApiDeps, caller: Caller, body: unknown): Promise<{ role: RoleRow }> {
  admin(caller, 'change roles');
  const name = roleName(body);
  const db = deps.db();
  await ensureEveryone(db, caller.owner, deps.now());
  if ((await ownRoleCount(db, caller.owner)) >= ROLES_MAX) throw new ApiError(`An organization keeps ${String(ROLES_MAX)} roles at most.`, 409);
  const id = await named(name, () => insertRole(db, { owner: caller.owner, name, by: caller.session.userId, now: deps.now() }));
  log.info({ owner: caller.owner, role: id, by: caller.session.userId }, 'roles: role created');
  return { role: await found(db, caller.owner, id) };
}

export async function changeRole(deps: RolesApiDeps, caller: Caller, id: string, body: unknown): Promise<{ role: RoleRow }> {
  admin(caller, 'change roles');
  const name = roleName(body);
  const db = deps.db();
  await editable(db, caller.owner, id);
  await named(name, () => renameRole(db, caller.owner, id, name, deps.now()));
  log.info({ owner: caller.owner, role: id, by: caller.session.userId }, 'roles: role renamed');
  return { role: await found(db, caller.owner, id) };
}

export async function removeRole(deps: RolesApiDeps, caller: Caller, id: string): Promise<{ deleted: true }> {
  admin(caller, 'change roles');
  const db = deps.db();
  await editable(db, caller.owner, id);
  await deleteRole(db, caller.owner, id);
  log.info({ owner: caller.owner, role: id, by: caller.session.userId }, 'roles: role deleted');
  return { deleted: true };
}

export async function setRoleMember(deps: RolesApiDeps, caller: Caller, id: string, membership: string, member: boolean): Promise<{ role: RoleRow }> {
  admin(caller, 'change roles');
  const db = deps.db();
  await editable(db, caller.owner, id);
  if (!(await membershipIn(db, caller.owner, membership))) throw new ApiError('no such member', 404);
  if (member) await addRoleMember(db, id, membership, caller.session.userId, deps.now());
  else await removeRoleMember(db, id, membership);
  log.info({ owner: caller.owner, role: id, membership, member, by: caller.session.userId }, 'roles: role member changed');
  return { role: await found(db, caller.owner, id) };
}
