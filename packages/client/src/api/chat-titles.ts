import { builtInDaemon } from '../auth/daemon.js';
import { filled, isRecord, str } from '../read.js';
import type { Chat } from './chats.js';
import { call } from './client.js';

export interface ChatTitle extends Pick<Chat, 'id' | 'agent' | 'title' | 'updatedAt'> {
  project: string | null;
}

const toChatTitle = (row: unknown): ChatTitle[] =>
  isRecord(row) && typeof row.id === 'string'
    ? [{ id: row.id, agent: str(row.agent), title: str(row.title), project: filled(row.project), updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : 0 }]
    : [];

export async function fetchChatTitles(): Promise<ChatTitle[]> {
  const body = await call({ method: 'GET', base: `${builtInDaemon()}/api/chats/titles` });
  if (!isRecord(body) || !Array.isArray(body.chats)) throw new Error('metro.box returned an unexpected answer.');
  return body.chats.flatMap(toChatTitle);
}
