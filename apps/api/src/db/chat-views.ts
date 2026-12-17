import { and, eq } from 'drizzle-orm';
import { agentOrderOf, chatSortOf, DEFAULT_CHAT_SORT, type ChatGroupBy, type ChatListView, type ChatSort } from '@metro-labs/core/chat-tags';
import type { Database } from './client.js';
import { chatViews } from './schema.js';

function storedOrder(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  try {
    return agentOrderOf(JSON.parse(raw)) ?? [];
  } catch {
    return [];
  }
}

export async function chatViewOf(db: Database, owner: string, userId: string): Promise<ChatListView> {
  const rows = await db.select({ groupBy: chatViews.groupBy, by: chatViews.sortBy, direction: chatViews.sortDir, agents: chatViews.agentOrder }).from(chatViews).where(and(eq(chatViews.owner, owner), eq(chatViews.userId, userId))).limit(1);
  return { groupBy: rows[0]?.groupBy ?? null, sort: chatSortOf(rows[0]) ?? DEFAULT_CHAT_SORT, agents: storedOrder(rows[0]?.agents) };
}

export interface ChatViewChange {
  groupBy: ChatGroupBy;
  sort: ChatSort | null;
  agents: string[] | null;
}

export async function setChatView(db: Database, owner: string, userId: string, view: ChatViewChange, now: number): Promise<void> {
  const sort = view.sort === null ? {} : { sortBy: view.sort.by, sortDir: view.sort.direction };
  const agents = view.agents === null ? {} : { agentOrder: JSON.stringify(view.agents) };
  const set = { groupBy: view.groupBy, updatedAt: now, ...sort, ...agents };
  await db.insert(chatViews).values({ owner, userId, ...set }).onConflictDoUpdate({ target: [chatViews.owner, chatViews.userId], set });
}
