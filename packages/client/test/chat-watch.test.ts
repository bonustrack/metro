import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { fetchChat, fetchSharedChat, viewTicket, watchTicket } from '../src/api/chats.js';
import { browserSocketUrl } from '../src/api/chat-turns.js';
import { installTestAccount } from './account-fixture.js';

const realFetch = globalThis.fetch;
const REV = 'r'.repeat(43);
const PAGE = { chat: { id: 'chat0000001', title: 'Plan', access: 'read' }, messages: [], people: [], ticket: '', watch: 'watch.one', rev: REV };

let urls: string[] = [];

function serve(...answers: unknown[]): void {
  urls = [];
  globalThis.fetch = ((url: string) => {
    urls.push(url);
    return Promise.resolve(new Response(JSON.stringify(answers.shift() ?? {}), { status: 200, headers: { 'content-type': 'application/json' } }));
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

describe('a watch ticket for a person who only reads a chat', () => {
  test('a chat read carries it next to the empty ticket, and a read that changed nothing brings a fresh one', async () => {
    serve(PAGE, { same: true, rev: REV, ticket: '', watch: 'watch.two' });
    const first = await fetchChat('chat0000001');
    expect([first.ticket, first.watch]).toEqual(['', 'watch.one']);
    const again = await fetchChat('chat0000001', true, first);
    expect([again.ticket, again.watch]).toEqual(['', 'watch.two']);
    expect(again.messages).toBe(first.messages);
  });

  test('an older api that sends none reads as no watch ticket, and a writer’s page has none', async () => {
    serve({ ...PAGE, watch: undefined }, { ...PAGE, ticket: 'view.one', watch: undefined }, { ...PAGE, watch: 7 });
    expect((await fetchChat('chat0000001')).watch).toBe('');
    expect(await fetchChat('chat0000001')).toMatchObject({ ticket: 'view.one', watch: '' });
    expect((await fetchChat('chat0000001')).watch).toBe('');
  });

  test('a guest’s shared page and its unchanged reads carry it too', async () => {
    const shared = { ...PAGE, viewer: 'guest', organization: 'Acme', agent: { id: 'agent000001', name: 'Ann', avatar: null, host: 'ann.agents.metro.box' } };
    serve(shared, { same: true, rev: REV, ticket: '', watch: 'watch.two' }, { ticket: '', watch: 'watch.three' });
    const first = await fetchSharedChat('chat0000001', true);
    if (first === 'member') throw new Error('expected the guest page');
    expect([first.watch, first.sharedAgent.host]).toEqual(['watch.one', 'ann.agents.metro.box']);
    const again = await fetchSharedChat('chat0000001', true, first);
    if (again === 'member') throw new Error('expected the guest page');
    expect(again.watch).toBe('watch.two');
    expect(await watchTicket('chat0000001')).toBe('watch.three');
    expect(urls.at(-1)?.endsWith('/api/shared/chats/chat0000001/ticket')).toBe(true);
  });

  test('a browser uses only a one-time path from this box, never the chat ticket or a supplied host', async () => {
    const path = `/api/chat/browser/${REV}`;
    const host = 'box.agents.metro.box';
    const socket = (): Promise<string> => browserSocketUrl(host, 'watch.one', 'browser0001');
    serve({ path }, { path: `wss://elsewhere.example${path}` }, { path: `${path}?query` }, { path: '/api/terminal/other' });
    expect(await socket()).toBe(`wss://${host}${path}`);
    expect(urls).toEqual([`https://${host}/api/chat/browser/tickets`]);
    for (let i = 0; i < 3; i += 1) await expect(socket()).rejects.toThrow();
  });

  test('a fresh ticket from metro.box gives the reader the watch ticket and the writer the view ticket', async () => {
    serve({ ticket: '', watch: 'watch.four' }, { ticket: 'view.two' }, { ticket: 'view.three' });
    expect(await watchTicket('chat0000002')).toBe('watch.four');
    expect(urls[0]?.endsWith('/api/chats/chat0000002/ticket')).toBe(true);
    expect(await viewTicket('chat0000002')).toBe('view.two');
    expect(await watchTicket('chat0000002')).toBe('');
  });
});
