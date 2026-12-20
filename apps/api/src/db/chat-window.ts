import { and, asc, eq, gte, lt } from 'drizzle-orm';
import type { Database } from './client.js';
import { messageColumns, type MessageRow } from './chats.js';
import { chatMessages } from './schema.js';

export const EARLIER_MAX = 500;

export async function messagesBetween(db: Database, chat: string, from: number, below: number): Promise<MessageRow[]> {
  if (below <= from) return [];
  return db
    .select(messageColumns)
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chat), gte(chatMessages.seq, from), lt(chatMessages.seq, below)))
    .orderBy(asc(chatMessages.seq))
    .limit(EARLIER_MAX);
}
