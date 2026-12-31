import { readItem, writeItem } from '@metro-labs/client/platform';
import type { GroupSectionKey } from './chat-groups.js';
import { createStore } from './store.js';

type FixedSection = 'pinned' | 'recent' | 'members' | 'notes' | 'workers' | 'usage' | 'machine' | 'projects' | 'statuses' | 'priority' | 'labels';

export type ChatSection = FixedSection | GroupSectionKey;

const KEY = 'metro.chats.collapsed';
const SECTIONS: readonly FixedSection[] = ['pinned', 'recent', 'members', 'notes', 'workers', 'usage', 'machine', 'projects', 'statuses', 'priority', 'labels'];
const GROUPS_MAX = 200;

const isGroup = (key: string): key is GroupSectionKey => /^group:(?:project|status|priority|label):[^,]{0,300}$/.test(key);

export const parseCollapsed = (stored: string | null): ReadonlySet<ChatSection> => {
  const kept = (stored ?? '').split(',');
  return new Set<ChatSection>([...SECTIONS.filter((section) => kept.includes(section)), ...kept.filter(isGroup).slice(-GROUPS_MAX)]);
};

const collapsed = createStore(
  () => parseCollapsed(readItem(KEY)),
  (next) => {
    writeItem(KEY, next.size === 0 ? null : [...next].join(','));
  },
);

export function toggleChatSection(section: ChatSection): void {
  const next = new Set(collapsed.get());
  if (next.has(section)) next.delete(section);
  else next.add(section);
  collapsed.set(next);
}

export const useCollapsedSections = collapsed.use;
