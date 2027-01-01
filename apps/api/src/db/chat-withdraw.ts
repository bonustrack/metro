import { and, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { lastSeq } from './chat-runs.js';
import { messageOf, replyOf, type MessageRow } from './chats.js';
import type { Database } from './client.js';
import { chatAgents, chatMessages, chatReads, chats } from './schema.js';

async function forget(tx: Database, chat: string, { id, at }: MessageRow): Promise<void> {
  const left = await lastSeq(tx, chat);
  const newest = sql`(select max("m"."at") from "chat_messages" as "m" where "m"."chat" = ${chat})`;
  await tx.update(chatAgents).set({ cursor: left }).where(and(eq(chatAgents.chat, chat), gt(chatAgents.cursor, left)));
  await tx.update(chatReads).set({ seenSeq: left }).where(and(eq(chatReads.chat, chat), gt(chatReads.seenSeq, left)));
  await tx.update(chatReads).set({ place: null, placePart: 0 }).where(and(eq(chatReads.chat, chat), eq(chatReads.place, id)));
  await tx
    .update(chats)
    .set({ stoppedSeq: sql`least(${chats.stoppedSeq}, ${left})`, updatedAt: sql`case when ${chats.updatedAt} = ${at} then ${newest} else ${chats.updatedAt} end` })
    .where(eq(chats.id, chat));
}

async function fromAnotherChat(db: Database, id: string): Promise<boolean> {
  const rows = await db.select({ id: chatMessages.id }).from(chatMessages).where(and(eq(chatMessages.id, id), isNotNull(chatMessages.fromChat))).limit(1);
  return rows.length > 0;
}

async function runReads(db: Database, chat: string, seq: number): Promise<boolean> {
  const runs = await db.select({ upTo: chatAgents.runSeq }).from(chatAgents).where(and(eq(chatAgents.chat, chat), isNotNull(chatAgents.run)));
  return runs.some(({ upTo }) => upTo === null || upTo >= seq);
}

async function waits(db: Database, chat: string, { id, seq, asked, answeredBy }: MessageRow): Promise<boolean> {
  const replies = Object.values(asked ?? { agent: null });
  if (seq === 1 || answeredBy !== null || replies.length === 0 || replies.some((reply) => reply !== null)) return false;
  return (await replyOf(db, chat, id)) === null && !(await runReads(db, chat, seq));
}

export async function waitingMessage(db: Database, chat: string, id: string, author: string): Promise<MessageRow | 'gone' | 'answered'> {
  const message = await messageOf(db, chat, id);
  if (message?.role !== 'user' || message.author !== author || (await fromAnotherChat(db, id))) return 'gone';
  return (await waits(db, chat, message)) ? message : 'answered';
}

export async function withdrawMessage(db: Database, chat: string, id: string, author: string): Promise<'gone' | 'answered' | 'withdrawn'> {
  return db.transaction(async (tx) => {
    await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chat)).for('update');
    await tx.select({ agent: chatAgents.agent }).from(chatAgents).where(eq(chatAgents.chat, chat)).for('update');
    const message = await waitingMessage(tx, chat, id, author);
    if (typeof message === 'string') return message;
    await tx.delete(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.id, id)));
    await forget(tx, chat, message);
    return 'withdrawn';
  });
}
