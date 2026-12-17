import { and, eq } from 'drizzle-orm';
import type { ChatListView } from '@metro-labs/core/chat-tags';
import type { Database } from './client.js';
import { chatViews } from './schema.js';

export async function chatViewOf(db: Database, owner: string, userId: string): Promise<ChatListView> {
  const rows = await db.select({ groupBy: chatViews.groupBy }).from(chatViews).where(and(eq(chatViews.owner, owner), eq(chatViews.userId, userId))).limit(1);
  return { groupBy: rows[0]?.groupBy ?? null };
}

export async function setChatView(db: Database, owner: string, userId: string, view: ChatListView, now: number): Promise<void> {
  const set = { groupBy: view.groupBy, updatedAt: now };
  await db.insert(chatViews).values({ owner, userId, ...set }).onConflictDoUpdate({ target: [chatViews.owner, chatViews.userId], set });
}
