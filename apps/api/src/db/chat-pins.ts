import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatPins } from './schema.js';

export async function pinsOf(db: Database, user: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ chat: chatPins.chat }).from(chatPins).where(and(eq(chatPins.userId, user), inArray(chatPins.chat, [...ids])));
  return new Set(rows.map((row) => row.chat));
}

export async function setPinned(db: Database, user: string, chat: string, pinned: boolean, now: number): Promise<void> {
  if (!pinned) {
    await db.delete(chatPins).where(and(eq(chatPins.userId, user), eq(chatPins.chat, chat)));
    return;
  }
  const [top] = await db.select({ first: sql<number | null>`min(${chatPins.position})` }).from(chatPins).where(eq(chatPins.userId, user));
  await db.insert(chatPins).values({ userId: user, chat, pinnedAt: now, position: (top?.first ?? 0) - 1 }).onConflictDoNothing();
}

export async function orderPins(db: Database, user: string, order: readonly string[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const [position, chat] of order.entries()) await tx.update(chatPins).set({ position }).where(and(eq(chatPins.userId, user), eq(chatPins.chat, chat)));
  });
}
