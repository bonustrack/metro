import { isRecord, positive as timeOf, unexpected } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { JSON_HEADERS, orNull } from './client.js';
import { orgCall } from './org-connectors.js';
import { policyOf, type ToolPolicy } from './policy.js';

export type GrantKind = 'connector' | 'skill' | 'memory' | 'machine' | 'agent' | 'gateway';

export type GrantItem = { kind: 'connector' | 'skill' | 'memory' | 'machine' | 'agent'; id: string } | { kind: 'gateway' };

export type GrantSubjectKind = 'role' | 'member';

export interface GrantSubject {
  kind: GrantSubjectKind;
  id: string;
}

export interface Grant {
  subject: GrantSubject;
  policy: ToolPolicy | null;
  createdAt: number | null;
}

export interface ItemAccess {
  grants: Grant[];
  blocked: string[];
}

export interface MemberItem {
  item: GrantItem;
  own: boolean;
  roles: string[];
  blocked: boolean;
}

export const takesPolicy = (kind: GrantKind): boolean => kind === 'connector' || kind === 'memory';

export const grantPath = (item: GrantItem): string => (item.kind === 'gateway' ? '/gateway' : `/${item.kind}/${encodeURIComponent(item.id)}`);

const grantsBase = (item: GrantItem): string => `${builtInDaemon()}/api/grants${grantPath(item)}`;

const subjectPath = (subject: string): string => `/${encodeURIComponent(subject)}`;

function toSubject(value: unknown): GrantSubject | null {
  if (!isRecord(value) || (value.kind !== 'role' && value.kind !== 'member') || typeof value.id !== 'string' || value.id === '') return null;
  return { kind: value.kind, id: value.id };
}

export function toGrant(value: unknown): Grant | null {
  if (!isRecord(value)) return null;
  const subject = toSubject(value.subject);
  if (subject === null) return null;
  return { subject, policy: isRecord(value.policy) ? policyOf(value.policy) : null, createdAt: timeOf(value.createdAt) };
}

export function toGrants(body: unknown): Grant[] {
  if (!isRecord(body) || !Array.isArray(body.grants)) throw unexpected();
  const seen = new Set<string>();
  return body.grants.map(toGrant).filter((grant): grant is Grant => {
    if (grant === null || seen.has(grant.subject.id)) return false;
    seen.add(grant.subject.id);
    return true;
  });
}

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one !== '') : []);

const toItemAccess = (body: unknown): ItemAccess => ({ grants: toGrants(body), blocked: isRecord(body) ? textsOf(body.blocked) : [] });

export function fetchGrants(item: GrantItem): Promise<ItemAccess | null> {
  return orNull(() => orgCall({ method: 'GET', base: grantsBase(item) }), toItemAccess);
}

export async function putGrant(item: GrantItem, subject: string, policy?: ToolPolicy): Promise<ItemAccess> {
  const body = takesPolicy(item.kind) ? { policy: policy ?? {} } : {};
  return toItemAccess(await orgCall({ method: 'PUT', base: grantsBase(item), path: subjectPath(subject), headers: { ...JSON_HEADERS }, body: JSON.stringify(body) }));
}

export const deleteGrant = async (item: GrantItem, subject: string): Promise<ItemAccess> => toItemAccess(await orgCall({ method: 'DELETE', base: grantsBase(item), path: subjectPath(subject) }));

const ITEM_KINDS: readonly string[] = ['connector', 'skill', 'memory', 'machine', 'agent'];

const isItemKind = (kind: unknown): kind is Exclude<GrantKind, 'gateway'> => typeof kind === 'string' && ITEM_KINDS.includes(kind);

function toMemberItem(value: unknown): MemberItem | null {
  if (!isRecord(value) || !isRecord(value.item)) return null;
  const { kind, id } = value.item;
  const rest = { own: value.own === true, roles: textsOf(value.roles), blocked: value.blocked === true };
  if (kind === 'gateway') return { item: { kind }, ...rest };
  return isItemKind(kind) && typeof id === 'string' && id !== '' ? { item: { kind, id }, ...rest } : null;
}

export function toMemberItems(body: unknown): MemberItem[] {
  if (!isRecord(body) || !Array.isArray(body.items)) throw unexpected();
  return body.items.map(toMemberItem).filter((row): row is MemberItem => row !== null);
}

const memberBase = (member: string): string => `${builtInDaemon()}/api/grants/members/${encodeURIComponent(member)}`;

export const fetchMemberItems = async (member: string): Promise<MemberItem[]> => toMemberItems(await orgCall({ method: 'GET', base: memberBase(member) }));

export const setMemberItem = async (member: string, item: GrantItem, on: boolean): Promise<MemberItem[]> => toMemberItems(await orgCall({ method: 'PUT', base: memberBase(member), path: grantPath(item), headers: { ...JSON_HEADERS }, body: JSON.stringify({ on }) }));
