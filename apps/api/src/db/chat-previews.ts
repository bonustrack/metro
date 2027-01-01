import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { ChatPreviewRole } from '@metro-labs/core/chat-preview';
import type { Database } from './client.js';
import { chatMessages, chats } from './schema.js';

const PREVIEW_BODY_BYTES_MAX = 2 * 1024 * 1024;

export interface LastMessageBody {
  id: string;
  role: ChatPreviewRole;
  author: string | null;
  agent: string | null;
  body: string | null;
}

export async function lastMessageBodiesOf(db: Database, ids: readonly string[]): Promise<Map<string, LastMessageBody>> {
  if (ids.length === 0) return new Map();
  const body = sql<string | null>`case when length(${chatMessages.body}) <= ${PREVIEW_BODY_BYTES_MAX} then ${chatMessages.body} else null end`.as('body');
  const latest = db
    .select({ id: chatMessages.id, role: chatMessages.role, author: chatMessages.author, agent: chatMessages.agent, body })
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chats.id), ne(chatMessages.role, 'event')))
    .orderBy(desc(chatMessages.seq))
    .limit(1)
    .as('latest');
  const rows = await db
    .select({ chat: chats.id, id: latest.id, role: latest.role, author: latest.author, agent: latest.agent, body: latest.body })
    .from(chats)
    .crossJoinLateral(latest)
    .where(inArray(chats.id, [...ids]));
  const result = new Map<string, LastMessageBody>();
  for (const row of rows) {
    if (row.role === 'event') continue;
    result.set(row.chat, { id: row.id, role: row.role, author: row.author, agent: row.agent, body: row.body });
  }
  return result;
}
