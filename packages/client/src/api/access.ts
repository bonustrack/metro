import { isRecord, recordOf } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import type { Decision } from './approvals.js';
import { JSON_HEADERS, NotFoundError, type CallInit } from './client.js';
import { isKeySecret, keyOf, KEY_SCOPES, toRemoteApprovals, type AgentKey, type KeyScope, type RemoteApproval } from './agent-keys.js';
import { orgCall } from './org-connectors.js';

export type MemberKey = AgentKey;

export interface OwnAccess {
  keys: MemberKey[];
  gateway: boolean;
}

export interface NewMemberKey {
  key: MemberKey;
  secret: string;
}

export type AccessApproval = RemoteApproval;

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const accessBase = (): string => `${builtInDaemon()}/api/access`;
const membersBase = (): string => `${builtInDaemon()}/api/organization/members`;
const segment = (value: string): string => `/${encodeURIComponent(value)}`;

async function orNull<T>(init: CallInit, read: (body: unknown) => T): Promise<T | null> {
  try {
    return read(await orgCall(init));
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export function toMemberKeys(body: unknown): MemberKey[] {
  if (!isRecord(body) || !Array.isArray(body.keys)) throw unexpected();
  return body.keys
    .flatMap((raw) => {
      const key = keyOf(raw);
      return key === null ? [] : [key];
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export const toOwnAccess = (body: unknown): OwnAccess => ({ keys: toMemberKeys(body), gateway: recordOf(body).gateway === true });

export const fetchOwnAccess = (): Promise<OwnAccess | null> => orNull({ method: 'GET', base: accessBase() }, toOwnAccess);

export async function createMemberKey(label: string, scopes: readonly KeyScope[]): Promise<NewMemberKey> {
  const asked = KEY_SCOPES.filter((scope) => scopes.includes(scope));
  const body = recordOf(await orgCall({ method: 'POST', base: accessBase(), path: '/keys', headers: { ...JSON_HEADERS }, body: JSON.stringify({ label: label.trim(), scopes: asked }) }));
  const key = keyOf(body.key);
  if (key === null || !isKeySecret(body.token)) throw unexpected();
  return { key, secret: body.token };
}

export async function revokeOwnKey(id: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: accessBase(), path: `/keys${segment(id)}` });
}

export const fetchMemberKeys = (membership: string): Promise<MemberKey[] | null> => orNull({ method: 'GET', base: membersBase(), path: `${segment(membership)}/keys` }, toMemberKeys);

export async function revokeMemberKey(membership: string, id: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: membersBase(), path: `${segment(membership)}/keys${segment(id)}` });
}

export const fetchAccessApprovals = (): Promise<AccessApproval[] | null> => orNull({ method: 'GET', base: accessBase(), path: '/approvals' }, toRemoteApprovals);

export async function decideAccessApproval(id: string, decision: Decision): Promise<void> {
  await orgCall({ method: 'POST', base: accessBase(), path: `/approvals${segment(id)}`, headers: { ...JSON_HEADERS }, body: JSON.stringify({ decision }) });
}

export const offeredScopes = (gateway: boolean): KeyScope[] => KEY_SCOPES.filter((scope) => scope !== 'gateway' || gateway);
