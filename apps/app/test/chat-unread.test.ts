import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { Chat, ChatPage } from '@metro-labs/client/api/chats';
import { leaveUnread, markChat } from '../src/lib/chat-queries.ts';
import { keepUnread, keptUnread, releaseUnread } from '../src/lib/kept-unread.ts';
import { orgKey } from '../src/lib/queries.ts';

const chat = (id: string, activity: Chat['activity'] = null): Chat => ({ id, agent: 'a', title: '', createdBy: 'ann', shared: 'private', members: [], pinned: false, manage: true, activity, createdAt: 1, updatedAt: 1 });

function cached(...chats: Chat[]): QueryClient {
  const client = new QueryClient();
  client.setQueryData(orgKey('chats'), chats);
  for (const one of chats) client.setQueryData<ChatPage>(orgKey('chat', one.id), { chat: one, messages: [], people: [], ticket: 't' });
  return client;
}

const listed = (client: QueryClient): string[] => (client.getQueryData<Chat[]>(orgKey('chats')) ?? []).map((one) => `${one.id}:${String(one.activity)}`);
const paged = (client: QueryClient, id: string): unknown => client.getQueryData<ChatPage>(orgKey('chat', id))?.chat.activity;
const stale = (client: QueryClient, id: string): boolean => client.getQueryState(orgKey('chat', id))?.isInvalidated === true;

function saver(): { calls: string[]; save: (id: string, unread: boolean) => Promise<void> } {
  const calls: string[] = [];
  return { calls, save: (id, unread) => { calls.push(`${id}:${String(unread)}`); return Promise.resolve(); } };
}

describe('the one chat held unread while it is open', () => {
  test('only the chat that was held is released, and a new hold replaces the old one', () => {
    keepUnread('one');
    expect(keptUnread('one')).toBe(true);
    releaseUnread('two');
    expect(keptUnread('one')).toBe(true);
    keepUnread('two');
    expect(keptUnread('one')).toBe(false);
    releaseUnread('two');
    expect(keptUnread('two')).toBe(false);
  });
});

describe('marking a chat as unread', () => {
  test('the open chat is held unread, shows as unread at once and is read again later', async () => {
    const client = cached(chat('one'), chat('two'));
    const { calls, save } = saver();
    await markChat(client, chat('one'), true, true, save);
    expect(calls).toEqual(['one:true']);
    expect(keptUnread('one')).toBe(true);
    expect(listed(client)).toEqual(['one:unread', 'two:null']);
    expect(paged(client, 'one')).toBe('unread');
    expect(stale(client, 'one')).toBe(true);
    expect(stale(client, 'two')).toBe(false);
    leaveUnread(client, 'one');
    expect(keptUnread('one')).toBe(false);
  });

  test('a read of the open chat that is still in flight ends before the mark is sent, so it cannot undo it', async () => {
    const client = cached(chat('one'));
    const order: string[] = [];
    let answer = (): void => undefined;
    const read = client.fetchQuery<ChatPage>({ queryKey: orgKey('chat', 'one'), queryFn: () => new Promise((resolve) => { answer = () => { order.push('read'); resolve({ chat: chat('one'), messages: [], people: [], ticket: 't' }); }; }), staleTime: 0 });
    const marked = markChat(client, chat('one'), true, true, () => { order.push('mark'); return Promise.resolve(); });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual([]);
    answer();
    await Promise.all([read, marked]);
    expect(order).toEqual(['read', 'mark']);
    expect(paged(client, 'one')).toBe('unread');
    leaveUnread(client, 'one');
  });

  test('a chat that is not open is not held, so opening it reads it', async () => {
    const client = cached(chat('one'));
    const { save } = saver();
    await markChat(client, chat('one'), true, false, save);
    expect(keptUnread('one')).toBe(false);
    expect(listed(client)).toEqual(['one:unread']);
    expect(stale(client, 'one')).toBe(true);
  });

  test('a working chat shows as unread once marked, and as working again once read', async () => {
    const client = cached(chat('one', 'working'));
    const { calls, save } = saver();
    await markChat(client, chat('one', 'working'), true, false, save);
    expect(calls).toEqual(['one:true']);
    expect(listed(client)).toEqual(['one:unread']);
    await markChat(client, chat('one', 'working'), false, false, save);
    expect(listed(client)).toEqual(['one:working']);
  });

  test('a mark the api refuses holds nothing and changes nothing on screen', async () => {
    const client = cached(chat('one'));
    const refused = (): Promise<void> => Promise.reject(new Error('refused'));
    await expect(markChat(client, chat('one'), true, true, refused)).rejects.toThrow('refused');
    expect(keptUnread('one')).toBe(false);
    expect(listed(client)).toEqual(['one:null']);
    expect(stale(client, 'one')).toBe(false);
  });

  test('marking as read lets go of the hold and clears the dot', async () => {
    const client = cached(chat('one', 'unread'));
    const { calls, save } = saver();
    keepUnread('one');
    await markChat(client, chat('one', 'unread'), false, true, save);
    expect(calls).toEqual(['one:false']);
    expect(keptUnread('one')).toBe(false);
    expect(listed(client)).toEqual(['one:null']);
    expect(paged(client, 'one')).toBeNull();
  });

  test('leaving a chat that was not held touches nothing', () => {
    const client = cached(chat('one'));
    leaveUnread(client, 'one');
    expect(stale(client, 'one')).toBe(false);
  });
});
