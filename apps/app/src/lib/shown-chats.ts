import type { Chat } from '@metro-labs/client/api/chats';
import type { ChatFilter } from '@metro-labs/core/chat-tags';
import { shownView } from './chat-board.js';
import { useDraftChats } from './chat-drafts.js';
import { filteredChats } from './chat-filters.js';
import { useChatsQuery, useChatViewQuery } from './chat-queries.js';
import { useNow } from './use-now.js';

export function useShownChats(chats: Chat[], filters: ChatFilter[]): Chat[] {
  const drafts = useDraftChats(filters.some((filter) => filter.field === 'has' && filter.value === 'draft'));
  return filteredChats(chats, filters, useNow(60_000), drafts);
}

export const unreadCount = (chats: Chat[]): number => chats.filter((chat) => chat.activity === 'unread').length;

export const unreadRows = (chats: Chat[], open: string | null, kept: string | null): Chat[] => chats.filter((chat) => chat.activity === 'unread' && (chat.id !== open || chat.id === kept));

export function useUnreadChats(): number {
  const chats = useChatsQuery().data;
  const view = useChatViewQuery();
  const shown = useShownChats(chats ?? [], view.data === undefined ? [] : (shownView(view.data).filters ?? []));
  return view.isPending ? 0 : unreadCount(shown);
}
