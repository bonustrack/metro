import type { Chat } from '@metro-labs/client/api/chats';
import { CHAT_PRIORITIES, tagKey, type ChatSort, type ChatSortBy, type ChatSortDirection, type ChatTagOptions } from '@metro-labs/core/chat-tags';

export const SORT_LABELS: Record<ChatSortBy, string> = { status: 'Status', created: 'Created', updated: 'Updated', priority: 'Priority' };

export const DIRECTION_LABELS: Record<ChatSortDirection, string> = { asc: 'Ascending', desc: 'Descending' };

const time = (value: number | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

function statusRanks(chats: readonly Chat[], options: ChatTagOptions): Map<string, number> {
  const listed = options.statuses.map(tagKey);
  const used = new Set(chats.flatMap((chat) => (chat.tags.status === null ? [] : [tagKey(chat.tags.status)])));
  const extra = [...used].filter((key) => !listed.includes(key)).sort((a, b) => a.localeCompare(b));
  return new Map([...listed, ...extra].map((key, at) => [key, at]));
}

function valueOf(chat: Chat, by: ChatSortBy, statuses: ReadonlyMap<string, number>): number | null {
  if (by === 'created') return time(chat.createdAt);
  if (by === 'updated') return time(chat.updatedAt) ?? time(chat.createdAt);
  if (by === 'status') return chat.tags.status === null ? null : (statuses.get(tagKey(chat.tags.status)) ?? null);
  return chat.tags.priority === null ? null : CHAT_PRIORITIES.length - CHAT_PRIORITIES.indexOf(chat.tags.priority);
}

function compare(a: number | null, b: number | null, direction: ChatSortDirection): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return direction === 'asc' ? a - b : b - a;
}

export function sortChats(chats: readonly Chat[], sort: ChatSort, options: ChatTagOptions): Chat[] {
  const statuses = sort.by === 'status' ? statusRanks(chats, options) : new Map<string, number>();
  return chats
    .map((chat, at) => ({ chat, at, value: valueOf(chat, sort.by, statuses) }))
    .sort((a, b) => compare(a.value, b.value, sort.direction) || compare(time(a.chat.updatedAt), time(b.chat.updatedAt), 'desc') || a.at - b.at)
    .map((row) => row.chat);
}
