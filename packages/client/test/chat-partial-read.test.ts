import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { fetchEarlierMessages } from '../src/api/chat-history.js';
import { fetchChat, fetchSharedChat, type ChatPage } from '../src/api/chats.js';
import { installTestAccount } from './account-fixture.js';

const realFetch = globalThis.fetch;
let urls: string[] = [];

function serve(...answers: unknown[]): void {
  urls = [];
  globalThis.fetch = ((url: string) => {
    urls.push(url);
    const body = answers.shift();
    return body === undefined ? Promise.reject(new Error('Unexpected request')) : Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  clearAccount();
  installTestAccount();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  clearAccount();
});

const REV = 'r'.repeat(43);
const NEXT = 'n'.repeat(43);
const BASE = '1.1.3.' + 'b'.repeat(43) + '.' + 'f'.repeat(32) + '.' + 's'.repeat(64);
const AFTER = '2.2.4.' + 'c'.repeat(43) + '.' + 'g'.repeat(32) + '.' + 't'.repeat(64);
const user = (seq: number, text = 'm' + String(seq)): Record<string, unknown> => ({ id: 'msg0000000' + String(seq), seq, role: 'user', author: 'user_1', text, files: [] });
const CHAT = { id: 'chat0000001', title: 'Plan' };
const SPEND = { micros: 40, workers: [] };
const MODEL = { worker: null, parent: null, connection: null, provider: 'codex', model: 'gpt-6.3-astra', calls: 1, tokens: 2, micros: 40 };
const FULL = { chat: CHAT, messages: [user(1), user(2), user(3)], people: [{ id: 'user_1', name: 'Ana' }], ticket: 'view.one', rev: REV, base: BASE, spend: SPEND, models: [MODEL], replyModels: [], place: null };
const partial = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ partial: true, rev: NEXT, base: AFTER, from: 2, after: 3, total: 3, chat: { ...CHAT, title: 'Plan B' }, messages: [user(3, 'edited'), user(4)], ticket: 'view.two', place: { message: 'msg00000004', part: 10 }, ...extra });

async function held(): Promise<ChatPage> {
  serve(FULL);
  return fetchChat('chat0000001');
}

describe('earlier messages for chat search', () => {
  const earlier = { chat: CHAT.id, messages: [user(1), user(2)], people: FULL.people };

  test('asks only for one chat and the exclusive cursor', async () => {
    serve(earlier);
    const history = await fetchEarlierMessages(CHAT.id, 3);
    expect(urls[0]?.endsWith('/api/chats/chat0000001/messages?before=3')).toBe(true);
    expect(history.messages.map((m) => m.text)).toEqual(['m1', 'm2']);
    expect(history.people[0]?.name).toBe('Ana');
  });

  test('rejects another chat and pages which cannot advance', async () => {
    serve({ ...earlier, chat: 'chat0000002' }, { ...earlier, messages: [user(3)] }, { ...earlier, messages: [user(2), user(1)] });
    for (let i = 0; i < 3; i += 1) await expect(fetchEarlierMessages(CHAT.id, 3)).rejects.toThrow();
  });
});

describe('reading a chat again by asking only for what changed', () => {
  test('a full read keeps the base the api gave, and the next read names it with its revision', async () => {
    const first = await held();
    expect(urls[0]?.endsWith('/api/chats/chat0000001?events=1&partial=1')).toBe(true);
    expect(first.base).toBe(BASE);
    serve({ same: true, rev: REV, ticket: 'view.two' });
    const again = await fetchChat('chat0000001', true, first);
    expect(urls[0]?.endsWith('?events=1&known=' + REV + '&partial=1&base=' + BASE)).toBe(true);
    expect(again.base).toBe(BASE);
    expect(again.messages).toBe(first.messages);
  });

  test('a partial answer drops what left the window, replaces what changed, adds what is new and keeps every part it leaves out', async () => {
    const first = await held();
    serve(partial());
    const merged = await fetchChat('chat0000001', true, first);
    expect(urls).toHaveLength(1);
    expect(merged.messages.map((m) => [m.seq, m.text])).toEqual([[2, 'm2'], [3, 'edited'], [4, 'm4']]);
    expect(merged.messages[0]).toBe(first.messages[1]);
    expect(merged.chat.title).toBe('Plan B');
    expect(merged.people).toBe(first.people);
    expect(merged.spend).toBe(first.spend);
    expect(merged.models).toBe(first.models);
    expect(merged.replyModels).toBe(first.replyModels);
    expect([merged.rev, merged.base, merged.ticket, merged.place]).toEqual([NEXT, AFTER, 'view.two', { message: 'msg00000004', part: 10 }]);
  });

  test('a part the answer names replaces the page copy, also when it became empty', async () => {
    const first = await held();
    serve(partial({ people: [], spend: null, models: [], replyModels: [{ message: 'msg00000004', used: [{ model: 'gpt-6.3-astra', connection: null }], limited: [], held: [] }] }));
    const merged = await fetchChat('chat0000001', true, first);
    expect([merged.people, merged.spend, merged.models]).toEqual([[], null, []]);
    expect(merged.replyModels.map((one) => one.message)).toEqual(['msg00000004']);
  });

  test('a message the page added itself is replaced by the copy the api sends', async () => {
    const first = await held();
    const local = { ...first, messages: [...first.messages, { ...first.messages[0], id: 'msg00000004', seq: 4, text: 'sent here' }] as ChatPage['messages'], rev: null };
    serve(partial({ messages: [user(4, 'kept on the api')] }));
    const merged = await fetchChat('chat0000001', true, local);
    expect(urls[0]?.includes('known=')).toBe(false);
    expect(urls[0]?.includes('&partial=1&base=' + BASE)).toBe(true);
    expect(merged.messages.map((m) => m.text)).toEqual(['m2', 'm3', 'kept on the api']);
  });

  test('an answer that does not fit the page copy makes it read the whole chat again', async () => {
    for (const odd of [{ total: 9 }, { total: 3.5 }, { after: null }, { messages: [user(2, 'x'), { ...user(3), id: 'msg0000000X' }, user(4)] }, { from: 'two' }, { messages: 'none' }]) {
      const first = await held();
      serve(partial(odd), { ...FULL, base: AFTER });
      const again = await fetchChat('chat0000001', true, first);
      expect(urls).toHaveLength(2);
      expect(urls[1]?.endsWith('?events=1&partial=1')).toBe(true);
      expect(again.base).toBe(AFTER);
      expect(again.messages.map((m) => m.seq)).toEqual([1, 2, 3]);
    }
  });

  test('an older api that sends no base gets reads without one, and a partial answer to a page with no copy is refused', async () => {
    serve({ ...FULL, base: undefined, rev: undefined });
    const old = await fetchChat('chat0000001');
    expect(old.base).toBeNull();
    serve(FULL);
    await fetchChat('chat0000001', true, old);
    expect(urls[0]?.endsWith('?events=1&partial=1')).toBe(true);
    serve(partial(), partial());
    await expect(fetchChat('chat0000001')).rejects.toThrow();
    expect(urls).toHaveLength(1);
  });

  test('a shared chat is always read whole', async () => {
    serve({ ...FULL, viewer: 'public' });
    const shared = await fetchSharedChat('chat0000001', false);
    expect(shared === 'member' ? '' : shared.base).toBe(BASE);
    expect(urls[0]?.includes('partial')).toBe(false);
  });
});
