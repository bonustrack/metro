import { useEffect, useMemo } from 'react';
import { focusManager, notifyManager, queryOptions, useQuery, useQueryClient, type QueryClient, type QueryKey, type QueryState, type UseQueryResult } from '@tanstack/react-query';
import { forOrganization } from '@metro-labs/client/auth/org-route';
import { HttpError } from '@metro-labs/client/api/client';
import { fetchChatSkills, type SkillChoice, type SkillSource } from '@metro-labs/client/api/chat-skills';
import { fetchChatTitles, type ChatTitle } from '@metro-labs/client/api/chat-titles';
import { fetchChatTagOptions, fetchChatTagUsage, fetchChatView, fetchFavoriteModels, orderFavoriteModels, saveChatTags, saveChatView, saveFavoriteModel } from '@metro-labs/client/api/chat-tags';
import { changeChat, fetchChat, fetchChats, markChatUnread, postChatMessage, type Chat, type ChatActivity, type ChatChange, type ChatMessage, type ChatPage, type ChatPlace } from '@metro-labs/client/api/chats';
import type { Server, ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { sameChatModel, type ChatModel, type SentModel } from '@metro-labs/core/chat';
import { CHATS_LISTED_MAX, type ChatListView, type ChatTagOptions, type ChatTagUsage, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { chatViewWithTag } from '@metro-labs/core/chat-view-tags';
import { replySettling, SETTLE_POLL_MS } from './chat-answered.js';
import { chatsAfter, optionsAfter, type TagEdit } from './board-edits.js';
import { shownView } from './chat-board.js';
import { fileInputsOf } from './chat-file-inputs.js';
import { pairFiles, type PickedFile } from './chat-files.js';
import { pinOrder } from './chat-groups.js';
import { handSent } from './chat-handover.js';
import { heldAs, rememberSend } from './chat-sends.js';
import { holdFiles } from './chat-uploads.js';
import { keepUnread, keptUnread, releaseUnread } from './kept-unread.js';
import { useLivePoll } from './live-state.js';
import { logError } from './log.js';
import { dropOffline, fromOffline } from './offline.js';
import { useOnline } from './online.js';
import { followPreset } from './new-chat-preset.js';
import { orgKey, sharedChatKeys, useServerStatuses } from './queries.js';
import { pollDelay } from './shared-poll.js';
import { mayLinkSkills, skillLinksOf, type SkillLinks } from './skill-links.js';

const CHAT_SINCE = '0.1.0-beta.341';

const LIST_POLL_MS = 30_000;
const WORKING_POLL_MS = 10_000;
const CHAT_POLL_MS = 10_000;
const VIEW_POLL_MS = 5 * 60_000;
const VIEW_RETRY_MS = 5_000;
const SKILLS_STALE_MS = 60_000;

const chatsKey = (): string[] => orgKey('chats');
const chatTitlesKey = (): string[] => orgKey('chats', 'titles');
const chatKey = (id: string): string[] => orgKey('chat', id);
const tagOptionsKey = (): string[] => orgKey('chat-tags');
const tagUsageKey = (): string[] => orgKey('chat-tags', 'usage');
const chatViewKey = (): string[] => orgKey('chat-view');
const favoritesKey = (): string[] => orgKey('chat-view', 'favorites');

const orgOf = (key: string[]): string | null => (key[1] === undefined || key[1] === 'none' ? null : key[1]);

let previewDemand = 0;

export function useChatPreviews(enabled: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return undefined;
    previewDemand += 1;
    const cached = client.getQueryData<Chat[]>(chatsKey());
    if (cached === undefined || cached.some((chat) => chat.lastMessage === undefined)) {
      refreshChats(client).catch(logError('chats'));
    }
    return () => {
      previewDemand = Math.max(0, previewDemand - 1);
    };
  }, [client, enabled]);
}

export function useChatsQuery(): UseQueryResult<Chat[]> {
  const client = useQueryClient();
  const key = chatsKey();
  const working = useLivePoll(WORKING_POLL_MS);
  const quiet = useLivePoll(LIST_POLL_MS);
  const preview = (): boolean => {
    const view = client.getQueryData<ChatListView>(chatViewKey());
    return previewDemand > 0 || (view !== undefined && shownView(view).fields?.includes('lastMessage') === true);
  };
  return useQuery({ queryKey: key, queryFn: () => forOrganization(orgOf(key), () => fetchChats(preview())), staleTime: 10_000, refetchInterval: (query) => (query.state.data?.some((chat) => chat.activity === 'working') === true ? working : quiet), ...fromOffline<Chat[]>(key) });
}

export function withOlderChats(listed: readonly Chat[], titles: readonly ChatTitle[]): ChatTitle[] {
  const known = new Set(listed.map((chat) => chat.id));
  const older = titles.filter((chat) => !known.has(chat.id));
  return [...listed.map(({ id, agent, title, updatedAt, tags }) => ({ id, agent, title, updatedAt, project: tags.project })), ...older];
}

export function useEveryChat(): ChatTitle[] {
  const key = chatTitlesKey();
  const listed = useChatsQuery().data;
  const full = listed !== undefined && listed.length >= CHATS_LISTED_MAX;
  const titles = useQuery({ queryKey: key, queryFn: () => forOrganization(orgOf(key), fetchChatTitles), enabled: full, refetchOnMount: true }).data;
  return useMemo(() => withOlderChats(listed ?? [], full ? (titles ?? []) : []), [listed, full, titles]);
}

export function useChatQuery(id: string): UseQueryResult<ChatPage> {
  const client = useQueryClient();
  const key = chatKey(id);
  const every = useLivePoll(CHAT_POLL_MS);
  return useQuery({ queryKey: key, queryFn: () => forOrganization(orgOf(key), () => fetchChat(id, focusManager.isFocused() && !keptUnread(id), client.getQueryData<ChatPage>(key))).then((page) => noteActivity(client, page)), staleTime: 5_000, refetchInterval: (query) => (replySettling(query.state.data, Date.now()) ? Math.min(every, SETTLE_POLL_MS) : every), ...fromOffline<ChatPage>(key), refetchOnMount: true });
}

async function rewrite<T>(client: QueryClient, key: QueryKey, change: (now: T) => T): Promise<void> {
  if (client.getQueryData<T>(key) === undefined) return;
  await client.cancelQueries({ queryKey: key, exact: true });
  client.setQueryData<T>(key, (now) => (now === undefined ? now : change(now)));
}

export async function noteActivity(client: QueryClient, page: ChatPage): Promise<ChatPage> {
  const listed = client.getQueryData<Chat[]>(chatsKey())?.find((c) => c.id === page.chat.id);
  if (listed !== undefined && listed.activity !== page.chat.activity) {
    await rewrite<Chat[]>(client, chatsKey(), (list) => list.map((c) => (c.id === page.chat.id ? { ...c, activity: page.chat.activity } : c)));
  }
  return page;
}

export async function putChat(client: QueryClient, chat: Chat): Promise<void> {
  const keepPreview = (existing: Chat): Chat => (chat.lastMessage === undefined && existing.lastMessage !== undefined ? { ...chat, lastMessage: existing.lastMessage } : chat);
  await rewrite<Chat[]>(client, chatsKey(), (list) => (list.some((c) => c.id === chat.id) ? list.map((c) => (c.id === chat.id ? keepPreview(c) : c)) : [chat, ...list]));
  await rewrite<ChatPage>(client, chatKey(chat.id), (page) => ({ ...page, chat, rev: null }));
}

const readAgain = (client: QueryClient, id: string): Promise<void> => client.invalidateQueries({ queryKey: chatKey(id), exact: true, refetchType: 'none' });

function markedAs(chat: Chat, unread: boolean): ChatActivity {
  if (unread) return 'unread';
  return chat.activity === 'working' ? 'working' : null;
}

async function readSettled(client: QueryClient, id: string): Promise<void> {
  await client.getQueryCache().find<ChatPage>({ queryKey: chatKey(id), exact: true })?.promise?.catch(() => undefined);
}

export async function markChat(client: QueryClient, chat: Chat, unread: boolean, open: boolean, save = markChatUnread): Promise<void> {
  if (unread && open) keepUnread(chat.id);
  else releaseUnread(chat.id);
  if (unread) await readSettled(client, chat.id);
  await save(chat.id, unread).catch((err: unknown) => {
    releaseUnread(chat.id);
    throw err;
  });
  await putChat(client, { ...chat, activity: markedAs(chat, unread) });
  await Promise.all([refreshChats(client), readAgain(client, chat.id)]);
}

export function leaveUnread(client: QueryClient, id: string): void {
  if (!keptUnread(id)) return;
  releaseUnread(id);
  readAgain(client, id).catch(logError('chat refresh'));
}

export const putChatPlace = (client: QueryClient, id: string, place: ChatPlace | null): Promise<void> => rewrite<ChatPage>(client, chatKey(id), (page) => ({ ...page, place }));

export const addMessage = (client: QueryClient, id: string, message: ChatMessage): Promise<void> =>
  rewrite<ChatPage>(client, chatKey(id), (page) => (page.messages.some((m) => m.id === message.id) ? page : { ...page, messages: [...page.messages, message], rev: null }));

const pageKeys = (client: QueryClient, id: string): QueryKey[] => [chatKey(id), ...client.getQueriesData({ queryKey: sharedChatKeys(id) }).map(([key]) => key)];

export async function dropMessage(client: QueryClient, id: string, message: string): Promise<void> {
  const without = (page: ChatPage | 'member'): ChatPage | 'member' => (page === 'member' ? page : { ...page, messages: page.messages.filter((m) => m.id !== message), rev: null });
  for (const key of pageKeys(client, id)) await rewrite(client, key, without);
}

export function lacksMessage(client: QueryClient, id: string, message: string): boolean {
  const pages = pageKeys(client, id).flatMap((key) => client.getQueryData<ChatPage | 'member'>(key) ?? []).filter((page) => page !== 'member');
  return pages.length > 0 && pages.every((page) => page.messages.every((m) => m.id !== message));
}

export async function dropChat(client: QueryClient, id: string): Promise<void> {
  await rewrite<Chat[]>(client, chatsKey(), (list) => list.filter((c) => c.id !== id));
  client.removeQueries({ queryKey: chatKey(id) });
  dropOffline(chatKey(id));
}

export async function refreshChat(client: QueryClient, id: string): Promise<void> {
  await Promise.all([client.invalidateQueries({ queryKey: chatKey(id) }), client.invalidateQueries({ queryKey: sharedChatKeys(id) })]);
}

export const refreshChats = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: chatsKey() });

export async function saveChat(client: QueryClient, id: string, change: ChatChange): Promise<void> {
  await putChat(client, await changeChat(id, change));
  refreshChat(client, id).catch(logError('chat refresh'));
}

export async function refreshChatList(client: QueryClient, openChats = false): Promise<void> {
  await Promise.all([refreshChats(client), openChats ? client.invalidateQueries({ queryKey: orgKey('chat') }) : undefined, client.invalidateQueries({ queryKey: chatViewKey() }), client.invalidateQueries({ queryKey: tagOptionsKey() })]);
}

export function useTagOptionsQuery(): UseQueryResult<ChatTagOptions> {
  const key = tagOptionsKey();
  return useQuery({ queryKey: key, queryFn: () => forOrganization(orgOf(key), fetchChatTagOptions), staleTime: 30_000, ...fromOffline<ChatTagOptions>(key) });
}

export function useTagUsageQuery(): UseQueryResult<ChatTagUsage> {
  const key = tagUsageKey();
  return useQuery({ queryKey: key, queryFn: () => forOrganization(orgOf(key), fetchChatTagUsage), refetchOnMount: 'always' });
}

export function keepTagUsage(client: QueryClient, usage: ChatTagUsage): void {
  client.setQueryData<ChatTagUsage>(tagUsageKey(), usage);
  Promise.all([refreshChats(client), client.invalidateQueries({ queryKey: chatViewKey() }), client.invalidateQueries({ queryKey: orgKey('chat') }), client.invalidateQueries({ queryKey: tagOptionsKey(), exact: true })]).catch(logError('chat tags refresh'));
}

export async function editTag(client: QueryClient, edit: TagEdit, save: () => Promise<ChatTagUsage>): Promise<void> {
  const { kind, from, to } = edit;
  const [chatsAt, optionsAt, viewAt] = [chatsKey(), tagOptionsKey(), chatViewKey()];
  await Promise.all([chatsAt, optionsAt, viewAt].map((queryKey) => client.cancelQueries({ queryKey, exact: true })));
  const before = { chats: client.getQueryData<Chat[]>(chatsAt), options: client.getQueryData<ChatTagOptions>(optionsAt), view: client.getQueryData<ChatListView>(viewAt) };
  notifyManager.batch(() => {
    client.setQueryData<Chat[]>(chatsAt, (now) => (now === undefined ? now : chatsAfter(now, edit)));
    client.setQueryData<ChatTagOptions>(optionsAt, (now) => (now === undefined ? now : optionsAfter(now, edit)));
    if (from !== null) client.setQueryData<ChatListView>(viewAt, (now) => (now === undefined ? now : chatViewWithTag(now, kind, from, to)));
  });
  try {
    keepTagUsage(client, await save());
    followPreset(edit);
  } catch (err) {
    notifyManager.batch(() => {
      client.setQueryData(chatsAt, before.chats);
      client.setQueryData(optionsAt, before.options);
      client.setQueryData(viewAt, before.view);
    });
    refreshChatList(client).catch(logError('chat list'));
    throw err;
  }
}

async function putTags(client: QueryClient, id: string, tags: ChatTags): Promise<void> {
  await rewrite<Chat[]>(client, chatsKey(), (list) => list.map((c) => (c.id === id ? { ...c, tags } : c)));
  await rewrite<ChatPage>(client, chatKey(id), (page) => ({ ...page, chat: { ...page.chat, tags }, rev: null }));
}

export async function changeChatTags(client: QueryClient, chat: Pick<Chat, 'id' | 'tags'>, change: ChatTagsChange): Promise<void> {
  const key = tagOptionsKey();
  await putTags(client, chat.id, { ...chat.tags, ...change });
  try {
    const saved = await saveChatTags(chat.id, change);
    client.setQueryData<ChatTagOptions>(key, saved.options);
    await putTags(client, chat.id, saved.tags);
  } catch (err) {
    await putTags(client, chat.id, chat.tags);
    throw err;
  }
  refreshChat(client, chat.id).catch(logError('chat refresh'));
}

const viewWait = (state: QueryState<ChatListView>): number => (state.error === null ? VIEW_POLL_MS : pollDelay(state, VIEW_RETRY_MS));

export function chatViewRead() {
  const key = chatViewKey();
  return queryOptions({
    queryKey: key,
    queryFn: () => forOrganization(orgOf(key), fetchChatView),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => viewWait(query.state),
    retryOnMount: (query) => Date.now() - query.state.errorUpdatedAt >= viewWait(query.state),
    ...fromOffline<ChatListView>(key),
  });
}

export const useChatViewQuery = (): UseQueryResult<ChatListView> => useQuery(chatViewRead());

export async function changeChatView(client: QueryClient, view: ChatListView): Promise<void> {
  const key = chatViewKey();
  await client.cancelQueries({ queryKey: key });
  const before = client.getQueryData<ChatListView>(key);
  client.setQueryData<ChatListView>(key, view);
  try {
    client.setQueryData<ChatListView>(key, await saveChatView(view));
  } catch (err) {
    client.setQueryData(key, before);
    throw err;
  }
}

export function useFavoriteModels(): UseQueryResult<ChatModel[]> {
  const key = favoritesKey();
  return useQuery({ queryKey: key, queryFn: () => forOrganization(orgOf(key), fetchFavoriteModels), staleTime: 30_000, retry: false, refetchOnWindowFocus: true });
}

const withFavorite = (list: readonly ChatModel[], model: ChatModel, favorite: boolean): ChatModel[] => [...list.filter((other) => !sameChatModel(other, model)), ...(favorite ? [model] : [])];

function placedFavorites(list: readonly ChatModel[], shown: readonly ChatModel[]): ChatModel[] {
  const listed = (model: ChatModel, among: readonly ChatModel[]): boolean => among.some((one) => sameChatModel(one, model));
  const next = shown.filter((model) => listed(model, list));
  return list.map((model) => (listed(model, shown) ? next.shift() ?? model : model));
}

async function changeFavorites(client: QueryClient, local: (list: readonly ChatModel[]) => ChatModel[], save: (list: ChatModel[]) => Promise<ChatModel[]>): Promise<void> {
  const key = favoritesKey();
  await client.cancelQueries({ queryKey: key, exact: true });
  const before = client.getQueryData<ChatModel[]>(key);
  const after = local(before ?? []);
  client.setQueryData<ChatModel[]>(key, after);
  try {
    client.setQueryData<ChatModel[]>(key, await save(after));
  } catch (err) {
    client.setQueryData(key, before);
    throw err;
  }
}

export const favoriteModel = (client: QueryClient, model: ChatModel, favorite: boolean): Promise<void> =>
  changeFavorites(client, (list) => withFavorite(list, model, favorite), () => saveFavoriteModel(model, favorite));

export const orderFavorites = (client: QueryClient, shown: readonly ChatModel[]): Promise<void> =>
  changeFavorites(client, (list) => placedFavorites(list, shown), orderFavoriteModels);

export function withPinOrder(list: readonly Chat[], order: readonly string[]): Chat[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  const pinned = list.filter((chat) => chat.pinned).sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
  return [...pinned, ...list.filter((chat) => !chat.pinned)];
}

export async function movePinned(client: QueryClient, visible: readonly string[]): Promise<string[]> {
  const key = chatsKey();
  const order = pinOrder(client.getQueryData<Chat[]>(key) ?? [], visible);
  await rewrite<Chat[]>(client, key, (list) => withPinOrder(list, order));
  return order;
}

export async function showSent(client: QueryClient, id: string, message: ChatMessage): Promise<void> {
  await addMessage(client, id, message);
  refreshChat(client, id).catch(logError('chat refresh'));
}

export function holdSent(message: ChatMessage, ticket: string, text: string, picked: readonly PickedFile[], context: string | null = null, agent?: string): void {
  const held = heldAs(message.id, agent);
  holdFiles(message.id, pairFiles(message.files, picked), held);
  rememberSend(held, ticket, text, message.files, context);
}

export async function sendChatMessage(client: QueryClient, host: string, id: string, text: string, picked: readonly PickedFile[] = [], model: SentModel | null = null): Promise<ChatMessage> {
  releaseUnread(id);
  const sent = await postChatMessage(id, text, await fileInputsOf(picked), model).catch((err: unknown) => {
    if (err instanceof HttpError && err.status === 409) refreshChat(client, id).catch(logError('chat refresh'));
    throw err;
  });
  holdSent(sent.message, sent.ticket, text, picked, sent.context);
  handSent(host, id, sent.message.id, sent.message.aside);
  await showSent(client, id, sent.message);
  refreshChats(client).catch(logError('chat list'));
  return sent.message;
}

export const useBoxStatus = (host: string | null): ServerStatus | undefined => useServerStatuses(host === null ? [] : [host])[0]?.data;

export type ChatGate = { kind: 'wait' } | { kind: 'open' } | { kind: 'closed'; why: string };

const closed = (why: string): ChatGate => ({ kind: 'closed', why });

export function chatGate(server: Server | undefined, status: ServerStatus | undefined): ChatGate {
  if (server === undefined) return closed('This agent is not in your organization any more.');
  if (server.kind === 'remote') return closed('This agent has no server, so it cannot chat yet.');
  if (status === undefined) return { kind: 'wait' };
  if (status.state === 'offline') return closed("The agent's server is offline.");
  if (status.state === 'stopped') return closed('The agent is stopped. Start it to chat.');
  if (status.state === 'updating') return closed('The agent is updating. Try again in a minute.');
  return olderThan(status.version, CHAT_SINCE) ? closed('Update this agent to chat with it here.') : { kind: 'open' };
}

const DEVICE_OFFLINE: ChatGate = { kind: 'wait' };

export function useReachableGate(gate: ChatGate): ChatGate {
  const online = useOnline();
  return online || gate.kind === 'closed' ? gate : DEVICE_OFFLINE;
}

export const skillsSourceOf = (agent: string, gate: ChatGate): SkillSource | null => (gate.kind === 'open' ? { agent } : null);

export const useChatSkillsQuery = (agent: string, enabled: boolean): UseQueryResult<SkillChoice[]> =>
  useQuery({ queryKey: orgKey('chat-skills', agent), queryFn: () => fetchChatSkills({ agent }), enabled, staleTime: SKILLS_STALE_MS, retry: false });

export function useSkillLinks(agent: string, messages: readonly ChatMessage[], live: boolean): SkillLinks {
  const wanted = useMemo(() => mayLinkSkills(messages), [messages]);
  const { data } = useChatSkillsQuery(agent, wanted || live);
  return useMemo(() => skillLinksOf(data), [data]);
}
