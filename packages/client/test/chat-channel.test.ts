import { afterEach, beforeEach, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { agentTickets, changeChat, fetchChat, postChatMessage, retrySend, stopChat } from '../src/api/chats.js';
import { installTestAccount } from './account-fixture.js';

const realFetch = globalThis.fetch;
let calls: { url: string; method: string; body: unknown }[] = [];

function serve(...answers: unknown[]): void {
  calls = [];
  globalThis.fetch = ((url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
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

const CHAT = { id: 'chat0000001', agent: 'nova0000001', title: 'Plan' };
const ASKED = { nova0000001: 'reply000001', iris0000001: null };
const QUESTION = { id: 'msg00000001', seq: 1, role: 'user', author: 'user_1', text: '@Nova and @Iris', files: [], asked: ASKED };
const REPLY = { id: 'reply000001', seq: 2, role: 'assistant', author: null, agent: 'nova0000001', replyTo: 'msg00000001', reply: { parts: [], state: 'done' } };
const CHANNEL = { agents: [{ id: 'nova0000001', read: 2, working: false }, { id: 'iris0000001', read: 0, working: true }], budget: { limit: 5, spent: 0.25, estimated: true, own: false }, notes: { revision: 2, agent: 'iris0000001', at: 5 } };
const PAGE = { chat: { ...CHAT, agents: ['nova0000001', 'iris0000001'] }, messages: [QUESTION, REPLY], people: [], ticket: 'view.one', rev: 'r'.repeat(43), base: null, channel: CHANNEL };

test('a chat names its agents, who was asked, who wrote each answer and how the channel stands', async () => {
  serve(PAGE);
  const page = await fetchChat(CHAT.id);
  expect(page.chat.agents).toEqual(['nova0000001', 'iris0000001']);
  expect(page.messages[0]?.asked).toEqual(ASKED);
  expect(page.messages[1]?.agent).toBe('nova0000001');
  expect(page.channel).toEqual(CHANNEL);
});

test('a partial read brings the channel as it is now', async () => {
  serve(PAGE);
  const known = await fetchChat(CHAT.id);
  serve({ partial: true, rev: 'n'.repeat(43), base: null, from: 1, after: 2, total: 2, chat: PAGE.chat, messages: [], ticket: 'view.two', channel: { ...CHANNEL, agents: [], notes: null } });
  expect((await fetchChat(CHAT.id, true, known)).channel).toEqual({ ...CHANNEL, agents: [], notes: null });
});

test('an api of the release before knows one agent, asks nobody by name and has no channel', async () => {
  serve({ ...PAGE, chat: CHAT, messages: [{ ...QUESTION, asked: undefined }], channel: undefined });
  const page = await fetchChat(CHAT.id);
  expect(page.chat.agents).toEqual(['nova0000001']);
  expect(page.messages[0]?.asked).toBeUndefined();
  expect(page.channel).toBeNull();
});

test('a message is sent to each agent it is addressed to, with its own ticket', async () => {
  serve({ message: QUESTION, ticket: 'send.nova', sends: [{ agent: 'nova0000001', ticket: 'send.nova', context: 'before' }, { agent: 'iris0000001', ticket: 'send.iris' }, { agent: 'broken' }] });
  const sent = await postChatMessage(CHAT.id, '@Nova and @Iris', [], null, 'reply000001');
  expect(calls[0]?.body).toEqual({ text: '@Nova and @Iris', repliesTo: 'reply000001' });
  expect(sent.sends).toEqual([
    { agent: 'nova0000001', ticket: 'send.nova', context: 'before' },
    { agent: 'iris0000001', ticket: 'send.iris', context: null },
  ]);
});

test('Try again and a fresh ticket name the agent only in a channel', async () => {
  serve({ ticket: 'a', text: 'hi' }, { ticket: 'b', text: 'hi' }, { ticket: 'c', watch: 'd' });
  await retrySend(CHAT.id, 'msg00000001');
  await retrySend(CHAT.id, 'msg00000001', 'iris0000001');
  expect(await agentTickets(CHAT.id, 'iris0000001')).toEqual({ ticket: 'c', watch: 'd' });
  expect(calls.map((c) => c.body)).toEqual([null, { agent: 'iris0000001' }, { agent: 'iris0000001' }]);
});

test('the agents, the budget and Stop all are calls to the chat', async () => {
  serve({ chat: PAGE.chat }, { stopped: true });
  await changeChat(CHAT.id, { agents: ['nova0000001', 'iris0000001'], budget: 12 });
  await stopChat(CHAT.id);
  expect(calls.map((c) => [c.method, new URL(c.url).pathname, c.body])).toEqual([
    ['PATCH', '/api/chats/chat0000001', { agents: ['nova0000001', 'iris0000001'], budget: 12 }],
    ['POST', '/api/chats/chat0000001/stop', null],
  ]);
});
