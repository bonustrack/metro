import { currentOrganization } from '@metro-labs/client/auth/org-route';
import { readItem, writeItem } from '@metro-labs/client/platform';

const KEY = 'metro.chat.agent';

const keyOf = (): string => `${KEY}:${currentOrganization() ?? 'none'}`;

export const lastAgent = (): string | null => readItem(keyOf()) ?? readItem(KEY);

export function keepAgent(id: string): void {
  writeItem(keyOf(), id);
}

export function agentUsage(chats: readonly { agent: string; createdBy: string }[], me: string | null): Map<string, number> {
  const used = new Map<string, number>();
  for (const chat of chats) if (chat.createdBy === me) used.set(chat.agent, (used.get(chat.agent) ?? 0) + 1);
  return used;
}

export function inOrder<T extends { id: string }>(agents: readonly T[], order: readonly string[]): T[] {
  const rank = new Map(order.map((id, at) => [id, at]));
  return [...agents].sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
}

export function arrangeAgents<T extends { id: string }>(agents: readonly T[], saved: readonly string[], usage: ReadonlyMap<string, number>): T[] {
  const byUse = [...agents].sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0));
  return inOrder(byUse, saved);
}
