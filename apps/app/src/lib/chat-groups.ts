import type { Chat } from '@metro-labs/client/api/chats';
import { DEFAULT_CHAT_SORT, hasTag, tagKey, uniqueTags, type ChatFieldKind, type ChatGroupBy, type ChatSectionKey, type ChatSort, type ChatTagOptions } from '@metro-labs/core/chat-tags';
import { orderedSections } from './chat-section-order.js';
import { sortChats } from './chat-sort.js';
import { pickedOf, tagNames } from './chat-tags.js';

export const GROUP_BY_CHOICES: readonly ChatFieldKind[] = ['project', 'label', 'status', 'priority'];

export const GROUP_BY_LABELS: Record<ChatFieldKind, string> = { project: 'Project', label: 'Label', status: 'Status', priority: 'Priority' };

export const NO_GROUP_TITLES: Record<ChatFieldKind, string> = { project: 'No project', label: 'No label', status: 'No status', priority: 'No priority' };

export type GroupSectionKey = `group:${string}`;

export interface ChatListSection {
  id: 'pinned' | 'recent' | GroupSectionKey;
  label: string;
  chats: Chat[];
  group?: ChatSectionKey;
}

export const groupKeyOf = (by: ChatFieldKind, name: string | null): GroupSectionKey => `group:${by}:${name === null ? '' : encodeURIComponent(tagKey(name))}`;

function namesInOrder(chats: readonly Chat[], by: ChatFieldKind, options: ChatTagOptions): string[] {
  const listed = tagNames(options, by);
  const used = uniqueTags(chats.flatMap((chat) => pickedOf(chat.tags, by)));
  const extra = used.filter((name) => !hasTag(listed, name)).sort((a, b) => a.localeCompare(b));
  return [...listed.filter((name) => hasTag(used, name)), ...extra];
}

const groupOf = (by: ChatFieldKind, name: string | null, label: string, chats: Chat[]): ChatListSection => ({ id: groupKeyOf(by, name), label, chats, group: name === null ? null : tagKey(name) });

function groupsOf(chats: Chat[], by: ChatGroupBy, options: ChatTagOptions, order: readonly ChatSectionKey[]): ChatListSection[] {
  if (by === null) return [{ id: 'recent', label: 'Recent', chats }];
  const named = namesInOrder(chats, by, options).map((name) => groupOf(by, name, name, chats.filter((chat) => hasTag(pickedOf(chat.tags, by), name))));
  const groups = [...named, groupOf(by, null, NO_GROUP_TITLES[by], chats.filter((chat) => pickedOf(chat.tags, by).length === 0))].filter((group) => group.chats.length > 0);
  return orderedSections(groups, (group) => group.group ?? null, order);
}

export function pinOrder(chats: readonly Chat[], moved: readonly string[]): string[] {
  const pinned = chats.filter((chat) => chat.pinned).map((chat) => chat.id);
  const visible = new Set(moved);
  const next = moved.filter((id) => pinned.includes(id));
  let index = 0;
  return pinned.map((id) => visible.has(id) ? next[index++] ?? id : id);
}

export function chatListSections(chats: readonly Chat[], by: ChatGroupBy, options: ChatTagOptions, sort: ChatSort = DEFAULT_CHAT_SORT, order: readonly ChatSectionKey[] = []): ChatListSection[] {
  const loose = sortChats(chats.filter((chat) => !chat.pinned), sort, options);
  const sections: ChatListSection[] = [{ id: 'pinned', label: 'Pinned', chats: chats.filter((chat) => chat.pinned) }, ...groupsOf(loose, by, options, order)];
  return sections.filter((section) => section.chats.length > 0);
}
