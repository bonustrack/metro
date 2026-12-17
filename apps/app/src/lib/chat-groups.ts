import type { Chat } from '@metro-labs/client/api/chats';
import { hasTag, tagKey, uniqueTags, type ChatGroupBy, type ChatTagKind, type ChatTagOptions } from '@metro-labs/core/chat-tags';
import { pickedOf, TAG_FIELDS } from './chat-tags.js';

export const GROUP_BY_CHOICES: readonly ChatTagKind[] = ['project', 'label', 'status'];

export const GROUP_BY_LABELS: Record<ChatTagKind, string> = { project: 'Project', label: 'Label', status: 'Status' };

const NO_GROUP_TITLES: Record<ChatTagKind, string> = { project: 'No project', label: 'No label', status: 'No status' };

export type GroupSectionKey = `group:${string}`;

export interface ChatListSection {
  id: 'pinned' | 'recent' | GroupSectionKey;
  label: string;
  chats: Chat[];
}

const groupKeyOf = (by: ChatTagKind, name: string | null): GroupSectionKey => `group:${by}:${name === null ? '' : encodeURIComponent(tagKey(name))}`;

function namesInOrder(chats: readonly Chat[], by: ChatTagKind, options: ChatTagOptions): string[] {
  const listed = options[TAG_FIELDS[by].list];
  const used = uniqueTags(chats.flatMap((chat) => pickedOf(chat.tags, by)));
  const extra = used.filter((name) => !hasTag(listed, name)).sort((a, b) => a.localeCompare(b));
  return [...listed.filter((name) => hasTag(used, name)), ...extra];
}

function groupsOf(chats: Chat[], by: ChatGroupBy, options: ChatTagOptions): ChatListSection[] {
  if (by === null) return [{ id: 'recent', label: 'Recent', chats }];
  const named = namesInOrder(chats, by, options).map((name): ChatListSection => ({ id: groupKeyOf(by, name), label: name, chats: chats.filter((chat) => hasTag(pickedOf(chat.tags, by), name)) }));
  return [...named, { id: groupKeyOf(by, null), label: NO_GROUP_TITLES[by], chats: chats.filter((chat) => pickedOf(chat.tags, by).length === 0) }];
}

export function chatListSections(chats: readonly Chat[], by: ChatGroupBy, options: ChatTagOptions): ChatListSection[] {
  const sections: ChatListSection[] = [{ id: 'pinned', label: 'Pinned', chats: chats.filter((chat) => chat.pinned) }, ...groupsOf(chats.filter((chat) => !chat.pinned), by, options)];
  return sections.filter((section) => section.chats.length > 0);
}
