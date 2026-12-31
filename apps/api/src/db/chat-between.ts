import { and, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { SESSIONS_LISTED_MAX } from '@metro-labs/core/chat-sessions';
import type { Database } from './client.js';
import { appendMessage, chatColumns, openTo, type ChatRow, type MessageRow } from './chats.js';
import { agents, chatAgents, chatMessages, chats } from './schema.js';

export async function siblingChats(db: Database, chat: ChatRow, agent: string, user: string, only: string | null = null): Promise<ChatRow[]> {
  const held = sql`exists (select 1 from ${chatAgents} where ${chatAgents.chat} = ${chats.id} and ${chatAgents.agent} = ${agent})`;
  const project = sql`${chats.project} = (select "p"."project" from "chats" as "p" where "p"."id" = ${chat.id})`;
  return db
    .select(chatColumns)
    .from(chats)
    .innerJoin(agents, and(eq(agents.id, chats.agent), eq(agents.owner, chats.owner)))
    .where(and(eq(chats.owner, chat.owner), held, ne(chats.id, chat.id), project, openTo(db, chat.owner, user), ...(only === null ? [] : [eq(chats.id, only)])))
    .orderBy(desc(chats.updatedAt), chats.id)
    .limit(SESSIONS_LISTED_MAX);
}

export async function lastAskedIn(db: Database, chat: string): Promise<{ id: string; hops: number } | null> {
  const [row] = await db.select({ id: chatMessages.id, hops: chatMessages.hops }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'))).orderBy(desc(chatMessages.seq)).limit(1);
  return row === undefined ? null : { id: row.id, hops: row.hops ?? 0 };
}

export async function wroteIn(db: Database, chat: string, user: string): Promise<boolean> {
  const rows = await db.select({ id: chatMessages.id }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), eq(chatMessages.author, user))).limit(1);
  return rows.length > 0;
}

export interface SendLimit {
  since: number;
  max: number;
}

export async function appendBetween(db: Database, from: string, row: Omit<MessageRow, 'seq'>, { since, max }: SendLimit): Promise<'sent' | 'limit' | 'full'> {
  return db.transaction(async (tx) => {
    await tx.select({ id: chats.id }).from(chats).where(inArray(chats.id, [from, row.chat])).orderBy(chats.id).for('update');
    const [sent] = await tx.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.fromChat, from), gt(chatMessages.at, since)));
    if ((sent?.count ?? 0) >= max) return 'limit';
    return (await appendMessage(tx, { ...row, fromChat: from }, [], { wakes: true })) === null ? 'full' : 'sent';
  });
}
