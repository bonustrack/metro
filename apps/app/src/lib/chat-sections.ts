import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from '@metro-labs/client/platform';

export type ChatSection = 'pinned' | 'recent' | 'members' | 'workers' | 'usage';

const KEY = 'metro.chats.collapsed';
const SECTIONS: readonly ChatSection[] = ['pinned', 'recent', 'members', 'workers', 'usage'];
const listeners = new Set<() => void>();
let collapsed: ReadonlySet<ChatSection> | null = null;

export const parseCollapsed = (stored: string | null): ReadonlySet<ChatSection> => {
  const kept = new Set((stored ?? '').split(','));
  return new Set(SECTIONS.filter((section) => kept.has(section)));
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
