import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chats, chatWorkers } from './schema.js';

export type ChatWorkerRow = typeof chatWorkers.$inferSelect;
export type ChatWorkerFacts = Omit<ChatWorkerRow, 'reply'>;

export async function keepWorker(db: Database, row: ChatWorkerRow): Promise<boolean> {
  const { facts, reply, state, endedAt } = row;
  const kept = await db
    .insert(chatWorkers)
    .values(row)
    .onConflictDoUpdate({
      target: chatWorkers.id,
      set: { facts, reply, state, endedAt },
      setWhere: and(eq(chatWorkers.chat, row.chat), or(isNull(chatWorkers.endedAt), isNotNull(sql`excluded.ended_at`))),
    })
    .returning({ id: chatWorkers.id });
  return kept.length > 0;
}

export function workersAmong(db: Database, owner: string, ids: readonly string[]): Promise<ChatWorkerFacts[]> {
  const { id, chat, facts, state, startedAt, endedAt } = chatWorkers;
  return db.select({ id, chat, facts, state, startedAt, endedAt }).from(chatWorkers).innerJoin(chats, and(eq(chats.id, chat), eq(chats.owner, owner))).where(inArray(id, [...ids]));
}

export async function workerOf(db: Database, chat: string, worker: string): Promise<ChatWorkerRow | null> {
  const [row] = await db.select().from(chatWorkers).where(and(eq(chatWorkers.chat, chat), eq(chatWorkers.id, worker))).limit(1);
  return row ?? null;
}
