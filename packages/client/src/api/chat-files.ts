import { baseFromSegment, refuseNoServer } from '../auth/daemon.js';
import { accessToken, refreshAccount } from './auth.js';
import { AuthError, call, callRaw } from './client.js';

export type ChatFileBody = Blob | ArrayBuffer;

const CHAT_TICKET_HEADER = 'x-metro-chat-ticket';

const filesUrl = (host: string, first: string, second: string): string => `${baseFromSegment(host)}/api/chat/files/${encodeURIComponent(first)}/${encodeURIComponent(second)}`;

export async function uploadChatFile(host: string, message: string, file: string, ticket: string, body: ChatFileBody): Promise<void> {
  await call({ method: 'PUT', base: filesUrl(host, message, file), headers: { [CHAT_TICKET_HEADER]: ticket, 'content-type': 'application/octet-stream' }, body });
}

const DOWNLOADS_AT_ONCE = 2;
const waiting: (() => void)[] = [];
let running = 0;

export async function queuedChatFile<T>(first: boolean, work: () => Promise<T>): Promise<T> {
  if (running < DOWNLOADS_AT_ONCE) running += 1;
  else
    await new Promise<void>((resolve) => {
      if (first) waiting.unshift(resolve);
      else waiting.push(resolve);
    });
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  }
}

export interface ChatFileRequest {
  url: string;
  headers: Record<string, string>;
}

export async function chatFileRequest(host: string, chat: string, file: string, ticket: string, fresh = false): Promise<ChatFileRequest> {
  const url = filesUrl(host, chat, file);
  refuseNoServer(url);
  const token = fresh ? ((await refreshAccount())?.accessToken ?? null) : await accessToken();
  if (token === null) throw new AuthError('not signed in');
  return { url, headers: { authorization: `Bearer ${token}`, [CHAT_TICKET_HEADER]: ticket } };
}

export function refuseCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw Object.assign(new Error('The request was cancelled.'), { name: 'AbortError' });
}

export function fetchChatFile(host: string, chat: string, file: string, ticket: string, first = false, signal?: AbortSignal): Promise<Blob> {
  return queuedChatFile(first, async () => {
    refuseCancelled(signal);
    const res = await callRaw({ method: 'GET', base: filesUrl(host, chat, file), headers: { [CHAT_TICKET_HEADER]: ticket }, signal });
    return res.blob();
  });
}
