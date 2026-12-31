import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatMessages, chats } from './schema.js';

export interface LastMessage {
  seq: number;
  replied: number;
  at: number;
  waiting: number | null;
}

const someReply = sql`("chat_messages"."answered_by" is not null or exists (select 1 from "chat_messages" as "r" where "r"."chat" = "chat_messages"."chat" and "r"."reply_to" = "chat_messages"."id"))`;

const severalAsked = sql`jsonb_path_exists(coalesce("chat_messages"."asked", '{}'), '$.keyvalue()[1]')`;

const answeredSql = sql<boolean>`(case when ${severalAsked} then not jsonb_path_exists("chat_messages"."asked", '$.* ? (@ == null)') else ${someReply} end)`;

export async function lastMessagesOf(db: Database, ids: readonly string[]): Promise<Map<string, LastMessage>> {
  if (ids.length === 0) return new Map();
  const latest = db
    .select({ seq: chatMessages.seq, at: chatMessages.at })
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chats.id), ne(chatMessages.role, 'event')))
    .orderBy(desc(chatMessages.seq))
    .limit(1)
    .as('latest');
  const asked = db
    .select({ at: chatMessages.at, answered: answeredSql.as('answered') })
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chats.id), eq(chatMessages.role, 'user'), sql`${chatMessages.asked} is distinct from '{}'::jsonb`))
    .orderBy(desc(chatMessages.seq))
    .limit(1)
    .as('asked');
  const replied = db
    .select({ seq: chatMessages.seq })
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chats.id), eq(chatMessages.role, 'assistant')))
    .orderBy(desc(chatMessages.seq))
    .limit(1)
    .as('replied');
  const rows = await db
    .select({ chat: chats.id, seq: latest.seq, replied: replied.seq, at: latest.at, askedAt: asked.at, answered: asked.answered })
    .from(chats)
    .crossJoinLateral(latest)
    .leftJoinLateral(asked, sql`true`)
    .leftJoinLateral(replied, sql`true`)
    .where(inArray(chats.id, [...ids]));
  return new Map(rows.map((row) => [row.chat, { seq: row.seq, replied: row.replied ?? 0, at: row.at, waiting: row.answered || row.askedAt === null ? null : row.askedAt }]));
}
