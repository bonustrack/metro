import { favoriteModelsOf, type ChatModel } from '@metro-labs/core/chat';
import { chatListViewOf, chatTagOptionsOf, chatTagsOf, type ChatListView, type ChatTagOptions, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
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

const viewOf = (body: unknown): ChatListView => chatListViewOf(isRecord(body) ? body.view : null);

export async function fetchChatView(): Promise<ChatListView> {
  return viewOf(await call({ method: 'GET', base: `${builtInDaemon()}/api/chats/view` }));
}

export async function saveChatView(view: ChatListView): Promise<ChatListView> {
  return viewOf(await call({ method: 'PUT', base: `${builtInDaemon()}/api/chats/view`, headers: JSON_HEADERS, body: JSON.stringify(view) }));
}

const favoritesUrl = (): string => `${builtInDaemon()}/api/chats/view/favorites`;

const favoritesOf = (body: unknown): ChatModel[] => favoriteModelsOf(isRecord(body) ? body.favorites : null);

export async function fetchFavoriteModels(): Promise<ChatModel[]> {
  return favoritesOf(await call({ method: 'GET', base: favoritesUrl() }));
}

export async function saveFavoriteModel(model: ChatModel, favorite: boolean): Promise<ChatModel[]> {
  return favoritesOf(await call({ method: 'PUT', base: favoritesUrl(), headers: JSON_HEADERS, body: JSON.stringify({ connection: model.connection, model: model.model, favorite }) }));
}

export async function orderFavoriteModels(order: readonly ChatModel[]): Promise<ChatModel[]> {
  const body = JSON.stringify({ order: order.map(({ connection, model }) => ({ connection, model })) });
  return favoritesOf(await call({ method: 'PUT', base: favoritesUrl(), headers: JSON_HEADERS, body }));
}
