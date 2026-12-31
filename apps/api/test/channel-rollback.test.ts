import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { dropAgentChats } from '../src/db/chat-agents.ts';
import { ALICE, channels, EMMA, NOVA, THEO, words, type Channels } from './channel-fixture.ts';
import { TEST_OWNER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

const toolReply = { parts: [{ type: 'tool', id: 'tool0000001', name: 'Bash', input: 'cat notes-of-one-agent', state: 'done', result: 'a private result' }, { type: 'text', text: 'Done' }], state: 'done', error: null };

async function answered(): Promise<string> {
  const { chat, message } = await on.start('Hello Emma');
  expect((await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: toolReply })).status).toBe(200);
  return chat;
}

const seenBefore = async (chat: string): Promise<unknown[]> =>
  (await on.held.db.execute(sql`SELECT chats.agent FROM chats INNER JOIN agents ON agents.id = chats.agent AND agents.owner = chats.owner WHERE chats.id = ${chat} AND chats.owner = ${TEST_OWNER}`)).rows.map((row) => row.agent);

const setAgents = async (chat: string, agents: string[]): Promise<void> => {
  expect((await on.api('PATCH', `/api/chats/${chat}`, { agents })).status).toBe(200);
  await on.quiet();
};

const listed = async (): Promise<unknown> => ((await on.api('GET', '/api/chats')).body.chats as { id: string }[]).map((chat) => chat.id);

describe('the release before, which reads a chat through chats.agent and gives that agent every tool call in it', () => {
  test('still finds a chat that only ever had one agent', async () => {
    const chat = await answered();
    expect(await seenBefore(chat)).toEqual([EMMA]);
  });

  test('finds no chat that has several agents or had them once, and this release finds them all', async () => {
    const chat = await answered();
    await setAgents(chat, [EMMA, NOVA]);
    expect(await seenBefore(chat)).toEqual([]);
    await setAgents(chat, [NOVA]);
    expect(await seenBefore(chat)).toEqual([]);
    const swapped = await answered();
    await setAgents(swapped, [THEO]);
    expect(await seenBefore(swapped)).toEqual([]);
    expect(await listed()).toEqual(expect.arrayContaining([chat, swapped]));
    for (const [id, agent] of [[chat, NOVA], [swapped, THEO]] as const) {
      expect((await on.api('GET', `/api/chats/${id}`)).body.chat).toMatchObject({ agent, agents: [agent], createdBy: ALICE });
      expect((await on.signed(agent, '/api/agents/chats/history', { chat: id })).status).toBe(200);
    }
    const next = await on.write(chat, 'And now?');
    expect((await on.signed(NOVA, '/api/agents/chats/reply', { chat, message: (next.body.message as { id: string }).id, reply: words('Yes') })).status).toBe(200);
  });

  test('leaves no chat behind when the last agent of a chat that had several is deleted', async () => {
    const chat = await answered();
    await setAgents(chat, [EMMA, NOVA]);
    await setAgents(chat, [NOVA]);
    await on.held.db.transaction((tx) => dropAgentChats(tx as never, NOVA));
    expect((await on.held.db.execute(sql`SELECT id FROM chats`)).rows).toEqual([]);
  });
});
