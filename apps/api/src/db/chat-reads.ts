import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatReads } from './schema.js';

export interface Seen {
  seq: number;
  unread: boolean;
}

export async function seenOf(db: Database, user: string, ids: readonly string[]): Promise<Map<string, Seen>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ chat: chatReads.chat, seq: chatReads.seenSeq, unread: chatReads.unread }).from(chatReads).where(and(eq(chatReads.userId, user), inArray(chatReads.chat, [...ids])));
  return new Map(rows.map((row) => [row.chat, { seq: row.seq, unread: row.unread }]));
}

export async function markSeen(db: Database, chat: string, user: string, seq: number): Promise<void> {
  const set = { seenSeq: sql`greatest(${chatReads.seenSeq}, ${seq})`, unread: false };
  await db.insert(chatReads).values({ chat, userId: user, seenSeq: seq }).onConflictDoUpdate({ target: [chatReads.chat, chatReads.userId], set, setWhere: sql`${chatReads.seenSeq} < ${seq} OR ${chatReads.unread}` });
}

export async function markUnread(db: Database, chat: string, user: string): Promise<void> {
  await db.insert(chatReads).values({ chat, userId: user, seenSeq: 0, unread: true }).onConflictDoUpdate({ target: [chatReads.chat, chatReads.userId], set: { unread: true } });
}

export interface ChatPlace {
  message: string;
  part: number;
}

export async function placeOf(db: Database, chat: string, user: string): Promise<ChatPlace | null> {
  const [row] = await db.select({ message: chatReads.place, part: chatReads.placePart }).from(chatReads).where(and(eq(chatReads.chat, chat), eq(chatReads.userId, user)));
  return row === undefined || row.message === null ? null : { message: row.message, part: row.part };
}

export async function setPlace(db: Database, chat: string, user: string, place: ChatPlace | null): Promise<void> {
  const set = { place: place?.message ?? null, placePart: place?.part ?? 0 };
  await db.insert(chatReads).values({ chat, userId: user, seenSeq: 0, ...set }).onConflictDoUpdate({ target: [chatReads.chat, chatReads.userId], set });
}
