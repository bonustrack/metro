import { isRecord } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { JSON_HEADERS, NotFoundError } from './client.js';
import { orgCall } from './org-connectors.js';
import { policyOf, type ToolPolicy } from './policy.js';

export type GrantKind = 'connector' | 'skill' | 'memory' | 'machine' | 'gateway';

export type GrantItem = { kind: 'connector' | 'skill' | 'memory' | 'machine'; id: string } | { kind: 'gateway' };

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

const unexpected = (): Error => new Error('Metro returned an unexpected response.');

export const takesPolicy = (kind: GrantKind): boolean => kind === 'connector' || kind === 'memory';

export const grantPath = (item: GrantItem): string => (item.kind === 'gateway' ? '/gateway' : `/${item.kind}/${encodeURIComponent(item.id)}`);

const grantsBase = (item: GrantItem): string => `${builtInDaemon()}/api/grants${grantPath(item)}`;

const subjectPath = (subject: string): string => `/${encodeURIComponent(subject)}`;

const timeOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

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

export async function fetchGrants(item: GrantItem): Promise<Grant[] | null> {
  try {
    return toGrants(await orgCall({ method: 'GET', base: grantsBase(item) }));
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export async function putGrant(item: GrantItem, subject: string, policy?: ToolPolicy): Promise<Grant[]> {
  const body = takesPolicy(item.kind) ? { policy: policy ?? {} } : {};
  return toGrants(await orgCall({ method: 'PUT', base: grantsBase(item), path: subjectPath(subject), headers: { ...JSON_HEADERS }, body: JSON.stringify(body) }));
}

export const deleteGrant = async (item: GrantItem, subject: string): Promise<Grant[]> => toGrants(await orgCall({ method: 'DELETE', base: grantsBase(item), path: subjectPath(subject) }));
