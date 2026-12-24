import { createHash } from 'node:crypto';
import { ID_RE } from '@metro-labs/core/ids';

const digest = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

let agentIdByKeyHash = new Map<string, string>();
let runnerKeyHash: string | null = null;

export interface KeyOwner {
  key: string;
  agentId: string;
}

const usable = (e: KeyOwner): boolean =>
  e.key !== '' && ID_RE.test(e.agentId);

export function setKeyMap(entries: KeyOwner[]): void {
  agentIdByKeyHash = new Map(
    entries.filter(usable).map((e) => [digest(e.key), e.agentId]),
  );
}

export function registerKey(key: string, agentId: string): void {
  if (!usable({ key, agentId })) return;
  agentIdByKeyHash.set(digest(key), agentId);
}

export function setRunnerKey(key: string | null): void {
  runnerKeyHash = key === null || key === '' ? null : digest(key);
}

function soleAgent(): string | undefined {
  const ids = new Set(agentIdByKeyHash.values());
  return ids.size === 1 ? [...ids][0] : undefined;
}

export const isRunnerKey = (token: string): boolean => runnerKeyHash !== null && digest(token) === runnerKeyHash;

export function agentIdForKey(token: string): string | undefined {
  if (token === '') return undefined;
  const hash = digest(token);
  return agentIdByKeyHash.get(hash) ?? (hash === runnerKeyHash ? soleAgent() : undefined);
}

export function hasAnyKey(): boolean {
  return agentIdByKeyHash.size > 0;
}
