import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { focusManager, QueryObserver } from '@tanstack/react-query';
import { toChat, type Chat, type ChatPage } from '@metro-labs/client/api/chats';
import { NotFoundError } from '@metro-labs/client/api/client';
import { NO_CHAT_LIST_VIEW } from '@metro-labs/core/chat-tags';
import { calls, serve, signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { chatViewRead, dropChat } from '../src/lib/chat-queries.ts';
import { followOffline, readOffline, saveOffline, setOfflineFiles, type OfflineFiles } from '../src/lib/offline.ts';
import { chatsToSave, saveRecentChats } from '../src/lib/offline-chats.ts';
import { clearSignedIn, makeQueryClient, orgKey } from '../src/lib/queries.ts';

Object.assign(globalThis, { __DEV__: false });
signedIn();

const chat = (id: string, updatedAt = 1, activity: string | null = null): Chat => toChat({ id, agent: 'agent', title: id, updatedAt, activity });
const page = (id: string, updatedAt = 1): ChatPage => ({
  chat: chat(id, updatedAt), messages: [], people: [], ticket: 'secret-ticket', watch: 'secret-watch', rev: null, base: null, spend: null, models: [], replyModels: [], channel: null, place: null,
});

let disk = new Map<string, string>();
const files: OfflineFiles = {
  read: (name) => disk.get(name) ?? null,
  write: (name, text) => { disk.delete(name); disk.set(name, text); },
  drop: (name) => { disk.delete(name); },
  dropAll: () => { disk.clear(); },
  newestFirst: () => [...disk.keys()].reverse(),
};
const keptChat = (id: string): ChatPage | undefined => readOffline(orgKey('chat', id)) as ChatPage | undefined;
const background = (): void => { focusManager.setFocused(false); };

describe('chats kept on the phone', () => {
  let client = makeQueryClient(() => undefined);
  let stop = (): void => undefined;

  beforeEach(() => {
    disk = new Map();
    setOfflineFiles(files);
    focusManager.setFocused(true);
    client = makeQueryClient(() => undefined);
    stop = followOffline(client);
  });

  afterEach(() => {
    stop();
    client.clear();
    setOfflineFiles(null);
    focusManager.setFocused(undefined);
  });

  test('a chat is saved when the app leaves the screen, without its tickets', () => {
    client.setQueryData(orgKey('chat', 'one'), page('one'));
    client.setQueryData(orgKey('chats', 'titles'), []);
    expect(disk.size).toBe(0);
    background();
    expect(keptChat('one')?.chat.id).toBe('one');
    expect(disk.size).toBe(1);
    expect([...disk.values()].join()).not.toContain('secret');
  });

  test('a new start shows the saved copy, then asks metro.box', async () => {
    saveOffline(orgKey('chat-view'), { ...NO_CHAT_LIST_VIEW, groupBy: 'project' });
    serve({ error: 'down' }, 502);
    const before = calls.length;
    const observer = new QueryObserver(client, chatViewRead());
    const leave = observer.subscribe(() => undefined);
    expect(observer.getCurrentResult().data?.groupBy).toBe('project');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(calls.length).toBe(before + 1);
    expect(observer.getCurrentResult().data?.groupBy).toBe('project');
    leave();
  });

  test('a damaged file reads as nothing', () => {
    saveOffline(orgKey('chats'), []);
    for (const name of disk.keys()) disk.set(name, '{"cut');
    expect(readOffline(orgKey('chats'))).toBeUndefined();
  });

  test('sign-out leaves nothing, even what was waiting to be saved', () => {
    saveOffline(orgKey('chat', 'one'), page('one'));
    client.setQueryData(orgKey('chat', 'two'), page('two'));
    clearSignedIn(client);
    background();
    expect(disk.size).toBe(0);
  });

  test('a deleted chat and one the person may no longer open are dropped', async () => {
    saveOffline(orgKey('chat', 'one'), page('one'));
    saveOffline(orgKey('chat', 'two'), page('two'));
    await dropChat(client, 'one');
    await client.fetchQuery({ queryKey: orgKey('chat', 'two'), retry: false, queryFn: () => Promise.reject(new NotFoundError('gone')) }).catch(() => undefined);
    expect(disk.size).toBe(0);
  });

  test('only the newest 60 chats stay', () => {
    for (let n = 0; n < 70; n += 1) client.setQueryData(orgKey('chat', `c${String(n)}`), page(`c${String(n)}`));
    background();
    expect(disk.size).toBe(60);
    expect(readOffline(orgKey('chat', 'c0'))).toBeUndefined();
    expect(readOffline(orgKey('chat', 'c69'))).toBeDefined();
  });

  test('recent chats are saved ahead, newest first, and never marked as read', async () => {
    const org = orgKey()[1] ?? '';
    const list = [chat('old', 1), chat('new', 9), chat('busy', 10, 'working')];
    expect(chatsToSave(list).map((one) => one.id)).toEqual(['new', 'old']);
    serve({ chat: { id: 'new', updatedAt: 9 }, messages: [], people: [], ticket: 'secret-ticket' });
    const before = calls.length;
    await saveRecentChats(client, org, [chat('new', 9)]);
    await saveRecentChats(client, org, [chat('new', 9)]);
    expect(calls.length).toBe(before + 1);
    expect(JSON.stringify(calls.at(-1))).toContain('seen=0');
    expect(keptChat('new')?.chat.updatedAt).toBe(9);
  });
});
