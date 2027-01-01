import { builtInDaemon } from '../auth/daemon.js';
import { isRecord } from '../read.js';
import { call } from './client.js';

export async function fetchChatNotes(chat: string, signal?: AbortSignal): Promise<string> {
  const body = await call({ method: 'GET', base: `${builtInDaemon()}/api/chats/${chat}/notes`, signal });
  if (!isRecord(body) || typeof body.text !== 'string') throw new Error('metro.box returned an unexpected answer.');
  return body.text;
}
