import type { QueryClient } from '@tanstack/react-query';
import { HttpError } from '@metro-labs/client/api/client';
import { postChatMessage, stopChat, type Chat, type ChatMessage } from '@metro-labs/client/api/chats';
import { uploadChatFile } from '@metro-labs/client/api/chat-files';
import { fileInputsOf } from './chat-file-inputs.js';
import { pairFiles, type PickedFile } from './chat-files.js';
import { handSent } from './chat-handover.js';
import { holdFiles, uploadAll } from './chat-uploads.js';
import { holdSent, refreshChat, refreshChats, showSent } from './chat-queries.js';
import { releaseUnread } from './kept-unread.js';
import { logError } from './log.js';

export type HostOf = (agent: string) => string | null;

export interface ChannelText {
  text: string;
  files?: readonly PickedFile[];
  repliesTo?: string | null;
}

function shareFiles(host: string | null, message: ChatMessage, picked: readonly PickedFile[], ticket: string): void {
  if (host === null || message.files.length === 0) return;
  holdFiles(message.id, pairFiles(message.files, picked));
  uploadAll(message.id, message.files, (file, body) => uploadChatFile(host, message.id, file.id, ticket, body)).catch(logError('chat file upload'));
}

export async function sendToChannel(client: QueryClient, { id, agent: keeper }: Pick<Chat, 'id' | 'agent'>, { text, files = [], repliesTo = null }: ChannelText, hostOf: HostOf): Promise<ChatMessage> {
  releaseUnread(id);
  const { message, ticket: upload, sends } = await postChatMessage(id, text, await fileInputsOf(files), null, repliesTo).catch((err: unknown) => {
    if (err instanceof HttpError && err.status === 409) refreshChat(client, id).catch(logError('chat refresh'));
    throw err;
  });
  for (const { agent, ticket, context } of sends) {
    const host = hostOf(agent);
    if (host === null) continue;
    holdSent(message, ticket, text, files, context, agent);
    handSent(host, id, message.id, false, agent);
  }
  if (sends.length === 0) shareFiles(hostOf(keeper), message, files, upload);
  await showSent(client, id, message);
  refreshChats(client).catch(logError('chat list'));
  return message;
}

export async function stopChannel(client: QueryClient, id: string): Promise<void> {
  await stopChat(id);
  await refreshChat(client, id);
}
