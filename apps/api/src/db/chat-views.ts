import { and, eq } from 'drizzle-orm';
import { chatSortOf, DEFAULT_CHAT_SORT, type ChatGroupBy, type ChatListView, type ChatSort } from '@metro-labs/core/chat-tags';
import type { Database } from './client.js';
import { chatViews } from './schema.js';

export async function chatViewOf(db: Database, owner: string, userId: string): Promise<ChatListView> {
  const rows = await db.select({ groupBy: chatViews.groupBy, by: chatViews.sortBy, direction: chatViews.sortDir }).from(chatViews).where(and(eq(chatViews.owner, owner), eq(chatViews.userId, userId))).limit(1);
  return { groupBy: rows[0]?.groupBy ?? null, sort: chatSortOf(rows[0]) ?? DEFAULT_CHAT_SORT };
}

export async function setChatView(db: Database, owner: string, userId: string, view: { groupBy: ChatGroupBy; sort: ChatSort | null }, now: number): Promise<void> {
  const set = { groupBy: view.groupBy, updatedAt: now, ...(view.sort === null ? {} : { sortBy: view.sort.by, sortDir: view.sort.direction }) };
  await db.insert(chatViews).values({ owner, userId, ...set }).onConflictDoUpdate({ target: [chatViews.owner, chatViews.userId], set });
}
