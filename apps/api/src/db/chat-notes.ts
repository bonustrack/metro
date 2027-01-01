import { eq } from 'drizzle-orm';
import { lockChat } from './chat-agents.js';
import type { Database } from './client.js';
import { chatNotes } from './schema.js';

export type NotesRow = typeof chatNotes.$inferSelect;

export async function notesOf(db: Database, chat: string): Promise<NotesRow | null> {
  const [row] = await db.select().from(chatNotes).where(eq(chatNotes.chat, chat)).limit(1);
  return row ?? null;
}

export async function notesMark(db: Database, chat: string): Promise<Omit<NotesRow, 'body' | 'chat'> | null> {
  const [row] = await db.select({ revision: chatNotes.revision, agent: chatNotes.agent, at: chatNotes.at }).from(chatNotes).where(eq(chatNotes.chat, chat)).limit(1);
  return row ?? null;
}

export async function changeNotes(db: Database, chat: string, change: (now: NotesRow | null) => Omit<NotesRow, 'chat' | 'revision'>): Promise<NotesRow> {
  return db.transaction(async (tx) => {
    await lockChat(tx, chat);
    const now = await notesOf(tx, chat);
    const next = { ...change(now), chat, revision: (now?.revision ?? 0) + 1 };
    await tx.insert(chatNotes).values(next).onConflictDoUpdate({ target: chatNotes.chat, set: next });
    return next;
  });
}
