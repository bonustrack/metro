import { currentOrganization } from '@metro-labs/client/auth/org-route';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { cleanChatTag, tagKey } from '@metro-labs/core/chat-tags';

const KEY = 'metro.chat.project';

const keyOf = (): string => `${KEY}:${currentOrganization() ?? 'none'}`;

export function lastProject(): string | null {
  const kept = cleanChatTag(readItem(keyOf()));
  return kept === '' ? null : kept;
}

export function startProject(kept: string | null, known: readonly string[] | undefined): string | null {
  if (kept === null || known === undefined) return kept;
  return known.find((name) => tagKey(name) === tagKey(kept)) ?? null;
}

export function keepProject(project: string | null): void {
  writeItem(keyOf(), project);
}
