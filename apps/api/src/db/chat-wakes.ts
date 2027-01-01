import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatAgents, chatMessages } from './schema.js';

export async function wakeAgents(db: Database, chat: string, except: readonly string[], at: number): Promise<void> {
  await db
    .update(chatAgents)
    .set({ wakeAt: at })
    .where(and(eq(chatAgents.chat, chat), isNull(chatAgents.wakeAt), except.length === 0 ? undefined : notInArray(chatAgents.agent, [...except])));
}

export async function markAnswered(db: Database, chat: string, agent: string | null | undefined, reply: string, answers: readonly string[]): Promise<void> {
  if (answers.length === 0) return;
  const asked = chatMessages.asked;
  await db
    .update(chatMessages)
    .set({
      answeredBy: sql`coalesce(${chatMessages.answeredBy}, ${reply})`,
      ...(typeof agent === 'string' ? { asked: sql`case when ${asked} -> ${agent}::text = 'null'::jsonb then jsonb_set(${asked}, array[${agent}::text], to_jsonb(${reply}::text)) else ${asked} end` } : {}),
    })
    .where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), inArray(chatMessages.id, [...answers])));
}

export async function readByAnswer(db: Database, chat: string, agent: string, answers: readonly string[], at: number): Promise<void> {
  if (answers.length === 0) return;
  const answered = db.select({ seq: sql`max(${chatMessages.seq})` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), inArray(chatMessages.id, [...answers])));
  await db
    .update(chatAgents)
    .set({
      cursor: sql`greatest(${chatAgents.cursor}, (${answered}))`,
      wakeAt: sql`case when ${chatAgents.run} is null and ${chatAgents.wakeAt} > ${at} then ${at} else ${chatAgents.wakeAt} end`,
    })
    .where(and(eq(chatAgents.chat, chat), eq(chatAgents.agent, agent)));
}
