import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { channels, EMMA, NOVA, words, type Answer, type Channels } from './channel-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const REPLY = '/api/agents/chats/reply';
const POST = '/api/agents/chats/post';

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

const messageId = (answer: Answer): string => (answer.body.message as { id: string }).id;

const reply = async (agent: string, chat: string, message: string, text: string, state = 'done'): Promise<number> => (await on.signed(agent, REPLY, { chat, message, reply: words(text, state) })).status;

const post = async (chat: string, after: string, id: string, text: string, state = 'done'): Promise<number> => (await on.signed(EMMA, POST, { chat, after, id, reply: words(text, state) })).status;

const stop = async (chat: string): Promise<void> => {
  expect((await on.api('POST', `/api/chats/${chat}/stop`)).status).toBe(200);
};

const said = async (chat: string): Promise<string[]> => (await on.rows(chat)).filter((row) => row.role === 'assistant').map((row) => `${row.reply?.state ?? ''}: ${row.reply?.parts[0]?.text ?? ''}`);

describe('what an agent sends after Stop all for a message from before it', () => {
  test('does not take the place of the part of the reply that was kept', async () => {
    const { chat, message } = await on.start('Hello Emma');
    await reply(EMMA, chat, message, 'Hello');
    await on.api('PATCH', `/api/chats/${chat}`, { agents: [EMMA, NOVA] });
    const asked = messageId(await on.write(chat, '@Nova do the big work'));
    await stop(chat);
    expect(await reply(NOVA, chat, asked, 'I have half', 'stopped')).toBe(200);
    expect(await reply(NOVA, chat, asked, 'All of it, late')).toBe(409);
    expect(await reply(EMMA, chat, message, 'Another hello')).toBe(409);
    expect(await said(chat)).toEqual(['done: Hello', 'stopped: I have half']);
    const next = messageId(await on.write(chat, '@Nova go on'));
    expect(await reply(NOVA, chat, next, 'Going')).toBe(200);
    expect(await reply(NOVA, chat, next, 'Going on')).toBe(200);
    expect(await said(chat)).toEqual(['done: Hello', 'stopped: I have half', 'done: Going on']);
  });

  test('does not take the place of what it posted, also in a chat with one agent', async () => {
    const { chat, message } = await on.start('Hello Emma');
    await reply(EMMA, chat, message, 'Working');
    expect(await post(chat, message, 'post0000001', 'Half of the report')).toBe(200);
    expect(await post(chat, message, 'post0000001', 'Most of the report')).toBe(200);
    await stop(chat);
    expect(await post(chat, message, 'post0000001', 'The report, late')).toBe(409);
    expect(await post(chat, message, 'post0000002', 'A second one')).toBe(409);
    expect(await said(chat)).toEqual(['done: Working', 'done: Most of the report']);
  });
});
