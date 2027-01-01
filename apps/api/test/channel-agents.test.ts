import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { ONE_AGENT_OUTSIDE } from '../src/chats/channel.ts';
import { dropAgentChats } from '../src/db/chat-agents.ts';
import { ALICE, BOB, CAROL, channels, EMMA, NOVA, THEO, words, type Answer, type Channels } from './channel-fixture.ts';
import { TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

let on: Channels;

beforeAll(async () => {
  on = await channels();
}, PGLITE_START_MS);
beforeEach(() => on.reset(), PGLITE_STEP_MS);
afterAll(() => on.close());

async function answered(): Promise<string> {
  const { chat, message } = await on.start('Hello Emma');
  await on.signed(EMMA, '/api/agents/chats/reply', { chat, message, reply: words('Hello') });
  return chat;
}

const change = (chat: string, body: Record<string, unknown>, who = ALICE, role: 'admin' | 'member' = 'member'): Promise<Answer> => on.api('PATCH', `/api/chats/${chat}`, body, who, role);
const agentsOf = async (chat: string): Promise<unknown> => ((await on.api('GET', `/api/chats/${chat}`)).body.chat as { agents: string[] }).agents;
const guest = { email: 'gina@elsewhere.example', access: 'read' };

describe('who may add an agent to a chat', () => {
  test('an agent of another organization, one with no server and one the person may not use are refused', async () => {
    const chat = await answered();
    await on.held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_STRANGER}, 'stranger', 'now', 'now')`);
    await on.held.db.execute(sql`UPDATE agents SET owner = ${TEST_STRANGER} WHERE id = ${NOVA}`);
    expect((await change(chat, { agents: [EMMA, NOVA] })).status).toBe(404);
    await on.held.db.execute(sql`UPDATE agents SET kind = 'remote', host = NULL WHERE id = ${THEO}`);
    expect((await change(chat, { agents: [EMMA, THEO] })).status).toBeGreaterThanOrEqual(400);
    await on.held.db.execute(sql`UPDATE agents SET owner = (SELECT owner FROM agents WHERE id = ${EMMA}) WHERE id = ${NOVA}`);
    await on.held.db.execute(sql`DELETE FROM item_grants WHERE agent = ${NOVA}`);
    expect((await change(chat, { agents: [EMMA, NOVA] })).status).toBeGreaterThanOrEqual(400);
    expect(await agentsOf(chat)).toEqual([EMMA]);
  });

  test('only a person who manages the chat changes its agents, and it always keeps one', async () => {
    const chat = await answered();
    expect((await change(chat, { agents: [EMMA, NOVA] }, BOB)).status).toBe(404);
    expect((await change(chat, { members: [BOB] })).status).toBe(200);
    expect((await change(chat, { agents: [EMMA, NOVA] }, BOB)).status).toBe(403);
    for (const agents of [[], [EMMA, EMMA], 'agent000002']) expect((await change(chat, { agents })).status).toBe(400);
    expect(await agentsOf(chat)).toEqual([EMMA]);
  });
});

describe('a chat with several agents and people outside the organization', () => {
  test('a chat with a guest or a public link takes no second agent', async () => {
    const guests = await answered();
    expect((await change(guests, { guests: [guest] }, ALICE, 'admin')).status).toBe(200);
    expect(await change(guests, { agents: [EMMA, NOVA] }, ALICE, 'admin')).toEqual({ status: 409, body: { error: ONE_AGENT_OUTSIDE } });
    const open = await answered();
    expect((await change(open, { public: true }, ALICE, 'admin')).status).toBe(200);
    expect((await change(open, { agents: [EMMA, NOVA] }, ALICE, 'admin')).status).toBe(409);
    for (const chat of [guests, open]) expect(await agentsOf(chat)).toEqual([EMMA]);
    expect((await change(open, { public: false, agents: [EMMA, NOVA] }, ALICE, 'admin')).status).toBe(200);
  });

  test('a chat with two agents takes no guest and no public link, also when both are asked at the same time', async () => {
    const chat = await answered();
    expect((await change(chat, { agents: [EMMA, NOVA] })).status).toBe(200);
    expect(await change(chat, { guests: [guest] }, ALICE, 'admin')).toEqual({ status: 409, body: { error: ONE_AGENT_OUTSIDE } });
    expect((await change(chat, { public: true }, ALICE, 'admin')).status).toBe(409);
    const both = await answered();
    const answers = await Promise.all([change(both, { public: true }, ALICE, 'admin'), change(both, { agents: [EMMA, NOVA] })]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect((await change(chat, { agents: [NOVA] })).status).toBe(200);
    expect((await change(chat, { public: true }, ALICE, 'admin')).status).toBe(200);
  });
});

describe('an agent that is deleted', () => {
  test('leaves its chats to the agents that stay, with every message, and takes only the chats it was alone in', async () => {
    const alone = await answered();
    const chat = await answered();
    await change(chat, { agents: [EMMA, NOVA] });
    await on.quiet();
    await on.held.db.transaction((tx) => dropAgentChats(tx as never, EMMA));
    await on.held.db.execute(sql`DELETE FROM agents WHERE id = ${EMMA}`);
    expect((await on.api('GET', `/api/chats/${alone}`)).status).toBe(404);
    expect(await agentsOf(chat)).toEqual([NOVA]);
    expect((await on.rows(chat)).filter((row) => row.role !== 'event').map((row) => row.reply?.parts[0]?.text ?? row.text)).toEqual(['Hello Emma', 'Hello']);
    const next = await on.write(chat, 'And now?');
    expect(next.status).toBe(200);
    expect(await on.ticket((next.body.tickets as { ticket: string }[] | undefined)?.[0]?.ticket ?? next.body.ticket)).toMatchObject({ agent: NOVA, act: 'send' });
    expect((await on.signed(NOVA, '/api/agents/chats/reply', { chat, message: (next.body.message as { id: string }).id, reply: words('Yes') })).status).toBe(200);
  });

  test('a chat goes with its last agent', async () => {
    const chat = await answered();
    await change(chat, { agents: [EMMA, NOVA] });
    await on.quiet();
    for (const agent of [NOVA, EMMA]) await on.held.db.transaction((tx) => dropAgentChats(tx as never, agent));
    expect((await on.api('GET', `/api/chats/${chat}`, undefined, CAROL)).status).toBe(404);
    expect((await on.held.db.execute(sql`SELECT id FROM chats WHERE id = ${chat}`)).rows).toEqual([]);
  });
});
