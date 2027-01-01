import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { textDigest } from '@metro-labs/http/chat-ticket';
import { TEST_OWNER } from './identity-helper.ts';
import { ALICE, BOB, channels, EMMA, NOVA, words, type Channels } from './channel-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

const chatOf = async (chat: string, who = ALICE): Promise<Record<string, unknown>> => (await on.api('GET', `/api/chats/${chat}`, undefined, who)).body.chat as Record<string, unknown>;

describe('a chat with one agent', () => {
  test('a message is for its agent: one ticket of that agent, bound to the message and its words, for the person who wrote it', async () => {
    const { chat, message, answer } = await on.start('Hello there', { members: [BOB] });
    expect(answer.body.chat).toMatchObject({ id: chat, agent: EMMA, title: 'Hello there', createdBy: ALICE, members: [BOB], activity: 'working' });
    expect(await on.ticket(answer.body.ticket)).toMatchObject({ act: 'send', organization: TEST_OWNER, agent: EMMA, chat, message, user: ALICE, author: ALICE, name: 'Alice', group: true, digest: textDigest('Hello there'), context: null });
    const next = await on.write(chat, 'And you?', BOB);
    const id = (next.body.message as { id: string }).id;
    expect(await on.ticket(next.body.ticket)).toMatchObject({ act: 'send', agent: EMMA, message: id, user: BOB, author: BOB, digest: textDigest('And you?') });
    expect((await on.api('GET', `/api/chats/${chat}`)).body.ticket).toBeString();
  });

  test('its reply answers the message, once, and a later save of the same reply replaces it', async () => {
    const { chat, message } = await on.start();
    const first = await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hello') });
    expect(first.status).toBe(200);
    const again = await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hello Alice') });
    expect(again.body.id).toBe(first.body.id);
    const rows = await on.rows(chat);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: message, role: 'user', author: ALICE, answeredBy: first.body.id, text: 'Hello there' });
    expect(rows[1]).toMatchObject({ role: 'assistant', author: null, replyTo: message, reply: words('Hello Alice') });
    expect((await chatOf(chat)).activity).toBeNull();
    expect((await chatOf(chat, ALICE)).agent).toBe(EMMA);
  });

  test('the same words as a silent answer are only words: the reply is kept and the person has an answer', async () => {
    const { chat, message } = await on.start();
    expect((await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('[pass] is a word') })).status).toBe(200);
    expect((await on.rows(chat))[0]?.answeredBy).toBeString();
  });

  test('a failed answer stays an error under the message, and Try again is refused once it has a reply', async () => {
    const { chat, message } = await on.start();
    const retry = await on.api('POST', `/api/chats/${chat}/messages/${message}/ticket`);
    expect(await on.ticket(retry.body.ticket)).toMatchObject({ act: 'send', agent: EMMA, message });
    await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: { parts: [], state: 'error', error: 'It broke' } });
    expect((await on.rows(chat))[1]?.reply).toEqual({ parts: [], state: 'error', error: 'It broke' });
    expect((await on.api('POST', `/api/chats/${chat}/messages/${message}/ticket`)).status).toBe(409);
  });

  test('an aside is read with the next message and gets no answer', async () => {
    const { chat, message } = await on.start('Hello', { members: [BOB] });
    await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hi') });
    const aside = await on.write(chat, '@Bob is this right?');
    expect(aside.body.message).toMatchObject({ role: 'user', aside: true });
    expect((await chatOf(chat)).activity).toBeNull();
    const next = await on.write(chat, 'So?', BOB);
    expect(JSON.parse(next.body.context as string)).toEqual([{ name: 'Alice', email: 'alice@example.com', text: '@Bob is this right?' }]);
  });

  test('its session, its workers and its history are its own: another agent of the organization is told there is no such chat', async () => {
    const { chat, message } = await on.start();
    const session = '11111111-2222-4333-8444-555555555555';
    expect((await on.signed(EMMA, '/api/agents/chats/session', { chat, session })).status).toBe(200);
    expect((await on.signed(EMMA, '/api/agents/chats/session/read', { chat })).body.session).toBe(session);
    expect((await on.signed(EMMA, '/api/agents/chats/workers', { chat, running: true })).status).toBe(200);
    expect((await chatOf(chat)).activity).toBe('working');
    for (const [path, body] of [
      ['reply', { chat, message, reply: words('No') }],
      ['post', { chat, id: 'post0000001', after: message, reply: words('No') }],
      ['title', { chat, title: 'No' }],
      ['workers', { chat, running: true }],
      ['tags', { chat }],
      ['session', { chat, session: null }],
      ['session/read', { chat }],
      ['history', { chat }],
    ] as const)
      expect((await on.signed(NOVA, `/api/agents/chats/${path}`, body)).status).toBe(404);
  });
});
