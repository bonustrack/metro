import { isRecord, recordOf } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { JSON_HEADERS, NotFoundError } from './client.js';
import { orgCall } from './org-connectors.js';

export type RoleBuiltin = 'everyone';

export interface OrgRole {
  id: string;
  name: string;
  builtin: RoleBuiltin | null;
  members: string[];
  createdAt: number | null;
}

export const ROLE_NAME_MAX = 64;

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const rolesBase = (): string => `${builtInDaemon()}/api/roles`;
const roleBase = (id: string): string => `${rolesBase()}/${encodeURIComponent(id)}`;
const json = (body: unknown): { headers: Record<string, string>; body: string } => ({ headers: { ...JSON_HEADERS }, body: JSON.stringify(body) });

const timeOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

const membersOf = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((one): one is string => typeof one === 'string' && one !== ''))] : []);

export function toRole(value: unknown): OrgRole | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '' || typeof value.name !== 'string' || value.name.trim() === '') return null;
  const builtin = value.builtin === 'everyone' ? 'everyone' : null;
  return { id: value.id, name: value.name, builtin, members: builtin === null ? membersOf(value.members) : [], createdAt: timeOf(value.createdAt) };
}

export function toRoles(body: unknown): OrgRole[] {
  if (!isRecord(body) || !Array.isArray(body.roles)) throw unexpected();
  return body.roles.map(toRole).filter((role): role is OrgRole => role !== null);
}

function oneRole(body: unknown): OrgRole {
  const role = toRole(recordOf(body).role);
  if (role === null) throw unexpected();
  return role;
}

export async function fetchRoles(): Promise<OrgRole[] | null> {
  try {
    return toRoles(await orgCall({ method: 'GET', base: rolesBase() }));
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export const createRole = async (name: string): Promise<OrgRole> => oneRole(await orgCall({ method: 'POST', base: rolesBase(), ...json({ name: name.trim() }) }));

export const renameRole = async (id: string, name: string): Promise<OrgRole> => oneRole(await orgCall({ method: 'PATCH', base: roleBase(id), ...json({ name: name.trim() }) }));

export async function deleteRole(id: string): Promise<void> {
  const body = await orgCall({ method: 'DELETE', base: roleBase(id) });
  if (recordOf(body).deleted !== true) throw unexpected();
}

const memberPath = (membership: string): string => `/members/${encodeURIComponent(membership)}`;

export const addRoleMember = async (id: string, membership: string): Promise<OrgRole> => oneRole(await orgCall({ method: 'PUT', base: roleBase(id), path: memberPath(membership) }));

export const removeRoleMember = async (id: string, membership: string): Promise<OrgRole> => oneRole(await orgCall({ method: 'DELETE', base: roleBase(id), path: memberPath(membership) }));

export const isEveryone = (role: Pick<OrgRole, 'builtin'>): boolean => role.builtin === 'everyone';
