import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from '@metro-labs/client/platform';
import type { GroupSectionKey } from './chat-groups.js';

type FixedSection = 'pinned' | 'recent' | 'members' | 'workers' | 'usage' | 'projects' | 'statuses' | 'priority' | 'labels';

export type ChatSection = FixedSection | GroupSectionKey;

const KEY = 'metro.chats.collapsed';
const SECTIONS: readonly FixedSection[] = ['pinned', 'recent', 'members', 'workers', 'usage', 'projects', 'statuses', 'priority', 'labels'];
const GROUPS_MAX = 200;

const isGroup = (key: string): key is GroupSectionKey => /^group:(?:project|status|priority|label):[^,]{0,300}$/.test(key);

const listeners = new Set<() => void>();
let collapsed: ReadonlySet<ChatSection> | null = null;

export const parseCollapsed = (stored: string | null): ReadonlySet<ChatSection> => {
  const kept = (stored ?? '').split(',');
  return new Set<ChatSection>([...SECTIONS.filter((section) => kept.includes(section)), ...kept.filter(isGroup).slice(-GROUPS_MAX)]);
};

const read = (): ReadonlySet<ChatSection> => {
  collapsed ??= parseCollapsed(readItem(KEY));
  return collapsed;
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function toggleChatSection(section: ChatSection): void {
  const next = new Set(read());
  if (next.has(section)) next.delete(section);
  else next.add(section);
  collapsed = next;
  writeItem(KEY, next.size === 0 ? null : [...next].join(','));
  for (const listener of listeners) listener();
}

export const useCollapsedSections = (): ReadonlySet<ChatSection> => useSyncExternalStore(subscribe, read, read);
