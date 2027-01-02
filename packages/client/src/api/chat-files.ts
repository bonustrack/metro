import { baseFromSegment, refuseNoServer } from '../auth/daemon.js';
import { accessToken, refreshAccount } from './auth.js';
import { AuthError, call, callRaw } from './client.js';

export type ChatFileBody = Blob | ArrayBuffer;

const CHAT_TICKET_HEADER = 'x-metro-chat-ticket';

const filesUrl = (host: string, first: string, second: string): string => `${baseFromSegment(host)}/api/chat/files/${encodeURIComponent(first)}/${encodeURIComponent(second)}`;

export async function uploadChatFile(host: string, message: string, file: string, ticket: string, body: ChatFileBody): Promise<void> {
  await call({ method: 'PUT', base: filesUrl(host, message, file), headers: { [CHAT_TICKET_HEADER]: ticket, 'content-type': 'application/octet-stream' }, body });
}

const readUrl = (host: string, chat: string, file: string, size: ChatFileSize): string => `${filesUrl(host, chat, file)}${size === 'preview' ? '?size=preview' : ''}`;

export type ChatFileSize = 'original' | 'preview';

interface Lane {
  places: number;
  running: number;
  waiting: (() => void)[];
}

const LANES: Record<ChatFileSize, Lane> = {
  original: { places: 2, running: 0, waiting: [] },
  preview: { places: 4, running: 0, waiting: [] },
};

export interface ChatFileRead {
  first?: boolean;
  size?: ChatFileSize;
  signal?: AbortSignal;
}

export async function queuedChatFile<T>({ first = false, size = 'original' }: ChatFileRead, work: () => Promise<T>): Promise<T> {
  const lane = LANES[size];
  if (lane.running < lane.places) lane.running += 1;
  else
    await new Promise<void>((resolve) => {
      if (first) lane.waiting.unshift(resolve);
      else lane.waiting.push(resolve);
    });
  try {
    return await work();
  } finally {
    const next = lane.waiting.shift();
    if (next === undefined) lane.running -= 1;
    else next();
  }
}

export interface ChatFileRequest {
  url: string;
  headers: Record<string, string>;
}

export async function chatFileRequest(host: string, chat: string, file: string, ticket: string, size: ChatFileSize = 'original', fresh = false): Promise<ChatFileRequest> {
  const url = readUrl(host, chat, file, size);
  refuseNoServer(url);
  const token = fresh ? ((await refreshAccount())?.accessToken ?? null) : await accessToken();
  if (token === null) throw new AuthError('not signed in');
  return { url, headers: { authorization: `Bearer ${token}`, [CHAT_TICKET_HEADER]: ticket } };
}

export function refuseCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw Object.assign(new Error('The request was cancelled.'), { name: 'AbortError' });
}

export function fetchChatFile(host: string, chat: string, file: string, ticket: string, read: ChatFileRead = {}): Promise<Blob> {
  const { size = 'original', signal } = read;
  return queuedChatFile(read, async () => {
    refuseCancelled(signal);
    const res = await callRaw({ method: 'GET', base: readUrl(host, chat, file, size), headers: { [CHAT_TICKET_HEADER]: ticket }, signal });
    return res.blob();
  });
}
