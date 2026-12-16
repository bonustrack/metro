import { chatTagOptionsOf, chatTagsOf, type ChatTagOptions, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { builtInDaemon } from '../auth/daemon.js';
import { isRecord } from '../read.js';
import { call, JSON_HEADERS } from './client.js';

export interface SavedChatTags {
  tags: ChatTags;
  options: ChatTagOptions;
}

export async function fetchChatTagOptions(): Promise<ChatTagOptions> {
  return chatTagOptionsOf(await call({ method: 'GET', base: `${builtInDaemon()}/api/chat-tags` }));
}

export async function saveChatTags(chat: string, change: ChatTagsChange): Promise<SavedChatTags> {
  const body = await call({ method: 'PUT', base: `${builtInDaemon()}/api/chats/${chat}/tags`, headers: JSON_HEADERS, body: JSON.stringify(change) });
  if (!isRecord(body) || !isRecord(body.tags)) throw new Error('metro.box returned an unexpected answer.');
  return { tags: chatTagsOf(body.tags), options: chatTagOptionsOf(body.options) };
}
