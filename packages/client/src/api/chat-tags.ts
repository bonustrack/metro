import { favoriteModelsOf, type ChatModel } from '@metro-labs/core/chat';
import { chatListViewOf, chatTagOptionsOf, chatTagsOf, chatTagUsageOf, type ChatListView, type ChatTagKind, type ChatTagOptions, type ChatTagUsage, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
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

function usageOf(body: unknown): ChatTagUsage {
  const usage = chatTagUsageOf(body);
  if (usage === null) throw new Error('metro.box returned an unexpected answer.');
  return usage;
}

const tagsUrl = (path: string): string => `${builtInDaemon()}/api/chat-tags/${path}`;

const inPath = (name: string): string => encodeURIComponent(/^\.{1,2}$/.test(name) ? `${name} ` : name);

const tagUrl = (kind: ChatTagKind, name: string): string => tagsUrl(`${kind}/${inPath(name)}`);

export const fetchChatTagUsage = async (): Promise<ChatTagUsage> => usageOf(await call({ method: 'GET', base: tagsUrl('usage') }));

export const createOrgTag = async (kind: ChatTagKind, name: string): Promise<ChatTagUsage> => usageOf(await call({ method: 'POST', base: tagsUrl(kind), headers: JSON_HEADERS, body: JSON.stringify({ name }) }));

export const renameOrgTag = async (kind: ChatTagKind, name: string, to: string): Promise<ChatTagUsage> => usageOf(await call({ method: 'PATCH', base: tagUrl(kind, name), headers: JSON_HEADERS, body: JSON.stringify({ name: to }) }));

export const deleteOrgTag = async (kind: ChatTagKind, name: string): Promise<ChatTagUsage> => usageOf(await call({ method: 'DELETE', base: tagUrl(kind, name) }));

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
