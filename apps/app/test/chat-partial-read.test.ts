import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { fetchChat, type ChatMessage, type ChatPage } from '@metro-labs/client/api/chats';
import { clearAccount } from '@metro-labs/client/auth/account';
import { installTestAccount } from '../../../packages/client/test/account-fixture.js';
import { addMessage, putChat } from '../src/lib/chat-queries.ts';
import { orgKey } from '../src/lib/queries.ts';

const ID = 'chat0000001';
const REV = 'r'.repeat(43);
const NEXT = 'n'.repeat(43);
const BASE = '1.0.3.' + 'b'.repeat(43) + '.' + 'f'.repeat(48) + '.' + 's'.repeat(80);
const AFTER = '1.0.4.' + 'c'.repeat(43) + '.' + 'g'.repeat(64) + '.' + 't'.repeat(80);
const realFetch = globalThis.fetch;
let urls: string[] = [];
let client: QueryClient;

const key = (): string[] => orgKey('chat', ID);
const user = (seq: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: 'msg0000000' + String(seq), seq, role: 'user', author: 'user_1', answeredBy: null, text: 'm' + String(seq), files: [], ...extra });
const reply = (seq: number, asked: number): Record<string, unknown> => ({ id: 'rep0000000' + String(seq), seq, role: 'assistant', author: null, replyTo: 'msg0000000' + String(asked), reply: { parts: [{ type: 'text', text: 'Done' }], state: 'done', error: null } });
const CHAT = { id: ID, title: 'Plan' };
const FULL = { chat: CHAT, messages: [user(1), reply(2, 1), user(3)], people: [{ id: 'user_1', name: 'Ana' }], ticket: 'view.one', rev: REV, base: BASE, spend: null, models: [], replyModels: [], place: null };

function serve(...answers: unknown[]): void {
  urls = [];
  globalThis.fetch = ((url: string) => {
    urls.push(url);
    const body = answers.shift();
    return body === undefined ? Promise.reject(new Error('Unexpected request')) : Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

const read = (): Promise<ChatPage> => client.fetchQuery({ queryKey: key(), queryFn: () => fetchChat(ID, true, client.getQueryData<ChatPage>(key())), staleTime: 0 });
const page = (): ChatPage | undefined => client.getQueryData<ChatPage>(key());

beforeEach(() => {
  installTestAccount();
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
});
afterEach(() => {
  client.clear();
  globalThis.fetch = realFetch;
  clearAccount();
});

describe('the open chat read again by what changed', () => {
  test('a sent message and a rename keep the base, and the next read swaps the sent copy for the saved one and answers the asked message', async () => {
    serve(FULL);
    await read();
    const sent = { ...(page()?.messages[2] as ChatMessage), id: 'msg00000004', seq: 4, text: 'sent here' };
    await addMessage(client, ID, sent);
    await putChat(client, { ...(page() as ChatPage).chat, title: 'Renamed here' });
    expect([page()?.rev, page()?.base]).toEqual([null, BASE]);
    serve({ partial: true, rev: NEXT, base: AFTER, from: 1, after: 3, total: 5, chat: { ...CHAT, title: 'Renamed' }, messages: [user(3, { answeredBy: 'rep00000005' }), user(4, { text: 'sent' }), reply(5, 3)], ticket: 'view.two', place: null });
    const merged = await read();
    expect(urls[0]?.includes('known=')).toBe(false);
    expect(urls[0]?.endsWith('&partial=1&base=' + BASE)).toBe(true);
    expect(merged.messages.map((m) => [m.id, m.text, m.answeredBy])).toEqual([['msg00000001', 'm1', null], ['rep00000002', null, null], ['msg00000003', 'm3', 'rep00000005'], ['msg00000004', 'sent', null], ['rep00000005', null, null]]);
    expect([merged.chat.title, merged.rev, merged.base, merged.ticket]).toEqual(['Renamed', NEXT, AFTER, 'view.two']);
    expect(merged.people).toEqual([{ id: 'user_1', name: 'Ana', email: null, picture: null }]);
  });

  test('a read that changed nothing keeps every message object, so no row draws again', async () => {
    serve(FULL);
    const first = await read();
    serve({ partial: true, rev: NEXT, base: AFTER, from: 1, after: 3, total: 3, chat: CHAT, messages: [], ticket: 'view.two', place: null });
    const again = await read();
    expect(again.messages.every((m, index) => m === first.messages[index])).toBe(true);
    expect(again.people).toBe(first.people);
  });

  test('an answer the copy cannot take is replaced by a whole read, never shown half merged', async () => {
    serve(FULL);
    await read();
    serve({ partial: true, rev: NEXT, base: AFTER, from: 1, after: 3, total: 3, chat: CHAT, messages: [user(9, { seq: 2 })], ticket: 'view.two', place: null }, { ...FULL, rev: NEXT, base: AFTER, messages: [user(1)] });
    const again = await read();
    expect(urls).toHaveLength(2);
    expect(again.messages.map((m) => m.id)).toEqual(['msg00000001']);
    expect(again.base).toBe(AFTER);
  });
});
