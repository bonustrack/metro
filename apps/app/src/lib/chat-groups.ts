import type { Chat } from '@metro-labs/client/api/chats';
import { DEFAULT_CHAT_SORT, hasTag, tagKey, uniqueTags, type ChatFieldKind, type ChatGroupBy, type ChatSort, type ChatTagOptions } from '@metro-labs/core/chat-tags';
import { sortChats } from './chat-sort.js';
import { pickedOf, tagNames } from './chat-tags.js';

export const GROUP_BY_CHOICES: readonly ChatFieldKind[] = ['project', 'label', 'status', 'priority'];

export const GROUP_BY_LABELS: Record<ChatFieldKind, string> = { project: 'Project', label: 'Label', status: 'Status', priority: 'Priority' };

const NO_GROUP_TITLES: Record<ChatFieldKind, string> = { project: 'No project', label: 'No label', status: 'No status', priority: 'No priority' };

export type GroupSectionKey = `group:${string}`;

export interface ChatListSection {
  id: 'pinned' | 'recent' | GroupSectionKey;
  label: string;
  chats: Chat[];
}

const groupKeyOf = (by: ChatFieldKind, name: string | null): GroupSectionKey => `group:${by}:${name === null ? '' : encodeURIComponent(tagKey(name))}`;

function namesInOrder(chats: readonly Chat[], by: ChatFieldKind, options: ChatTagOptions): string[] {
  const listed = tagNames(options, by);
  const used = uniqueTags(chats.flatMap((chat) => pickedOf(chat.tags, by)));
  const extra = used.filter((name) => !hasTag(listed, name)).sort((a, b) => a.localeCompare(b));
  return [...listed.filter((name) => hasTag(used, name)), ...extra];
}

function groupsOf(chats: Chat[], by: ChatGroupBy, options: ChatTagOptions): ChatListSection[] {
  if (by === null) return [{ id: 'recent', label: 'Recent', chats }];
  const named = namesInOrder(chats, by, options).map((name): ChatListSection => ({ id: groupKeyOf(by, name), label: name, chats: chats.filter((chat) => hasTag(pickedOf(chat.tags, by), name)) }));
  return [...named, { id: groupKeyOf(by, null), label: NO_GROUP_TITLES[by], chats: chats.filter((chat) => pickedOf(chat.tags, by).length === 0) }];
}

export function chatListSections(chats: readonly Chat[], by: ChatGroupBy, options: ChatTagOptions, sort: ChatSort = DEFAULT_CHAT_SORT): ChatListSection[] {
  const loose = sortChats(chats.filter((chat) => !chat.pinned), sort, options);
  const sections: ChatListSection[] = [{ id: 'pinned', label: 'Pinned', chats: chats.filter((chat) => chat.pinned) }, ...groupsOf(loose, by, options)];
  return sections.filter((section) => section.chats.length > 0);
}
