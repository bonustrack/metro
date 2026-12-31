import type { QueryClient } from '@tanstack/react-query';
import { HttpError } from '@metro-labs/client/api/client';
import { postChatMessage, stopChat, type ChatMessage } from '@metro-labs/client/api/chats';
import { fileInputOf, type PickedFile } from './chat-files.js';
import { handSent } from './chat-handover.js';
import { holdSent, refreshChat, refreshChats, showSent } from './chat-queries.js';
import { releaseUnread } from './kept-unread.js';
import { logError } from './log.js';

export type HostOf = (agent: string) => string | null;

export interface ChannelText {
  text: string;
  files?: readonly PickedFile[];
  repliesTo?: string | null;
}

export async function sendToChannel(client: QueryClient, id: string, { text, files = [], repliesTo = null }: ChannelText, hostOf: HostOf): Promise<ChatMessage> {
  releaseUnread(id);
  const { message, sends } = await postChatMessage(id, text, files.map(fileInputOf), null, repliesTo).catch((err: unknown) => {
    if (err instanceof HttpError && err.status === 409) refreshChat(client, id).catch(logError('chat refresh'));
    throw err;
  });
  for (const { agent, ticket, context } of sends) {
    const host = hostOf(agent);
    if (host === null) continue;
    holdSent(message, ticket, text, files, context, agent);
    handSent(host, id, message.id, false, agent);
  }
  await showSent(client, id, message);
  refreshChats(client).catch(logError('chat list'));
  return message;
}

export async function stopChannel(client: QueryClient, id: string): Promise<void> {
  await stopChat(id);
  await refreshChat(client, id);
}
