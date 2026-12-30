import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { textDigest, verifyChatTicket } from '@metro-labs/http/chat-ticket';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const AGENT = 'agent000001';
const REPLY = { parts: [{ type: 'text', text: 'Hello' }], state: 'done', error: null };

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let ours: SignedAgent;
const now = Date.parse('2026-12-16T09:00:00.000Z');
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };
const ticketKeys = { keyFor: (kid: string) => Promise.resolve(kid === 'chat-key' ? pair.publicKey : null) };
const seal = randomBytes(32);

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

interface Row {
  id: string;
  role: string;
  text: string;
  answeredBy: string | null;
  aside?: boolean;
  mentions?: { id: string; name: string }[];
}

async function api(method: string, path: string, body?: unknown, who = ALICE): Promise<Answer> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: TEST_OWNER, role: 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const messageOf = (answer: Answer): Row => answer.body.message as Row;

async function start(text = 'Hello there', members: string[] = [BOB]): Promise<{ chat: string; message: string }> {
  const res = await api('POST', '/api/chats', { agent: AGENT, text, members });
  expect(res.status).toBe(200);
  return { chat: (res.body.chat as { id: string }).id, message: messageOf(res).id };
}

const write = (chat: string, text: string, who = ALICE): Promise<Answer> => api('POST', `/api/chats/${chat}/messages`, { text }, who);

const rows = async (chat: string): Promise<Row[]> => (await api('GET', `/api/chats/${chat}`)).body.messages as Row[];

const activity = async (): Promise<unknown> => ((await api('GET', '/api/chats')).body.chats as { activity: unknown }[])[0]?.activity;

const reply = (chat: string, message: string): Promise<Response> => agentCall({ base, host } as never, ours, '/api/agents/chats/reply', { chat, message, reply: REPLY }, now);

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'owner', 'now', 'now')`);
  for (const [user, name] of [[ALICE, 'Alice'], [BOB, 'Bob'], [CAROL, 'Carol Stone']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${user.slice(-3).toLowerCase()}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  await held.db.execute(sql`UPDATE agents SET name = 'Emma' WHERE id = ${AGENT}`);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('mentions in a chat', () => {
  test('a message keeps who it mentions, the agent included, and still waits for the agent', async () => {
    const { chat, message } = await start('@Emma say hi to @Bob');
    expect((await rows(chat))[0]).toMatchObject({ id: message, role: 'user', answeredBy: null, mentions: [{ id: AGENT, name: 'Emma' }, { id: BOB, name: 'Bob' }] });
    expect((await rows(chat))[0]?.aside).toBeUndefined();
    const sent = await write(chat, 'thanks @emma');
    expect(messageOf(sent)).toMatchObject({ role: 'user', answeredBy: null, mentions: [{ id: AGENT, name: 'Emma' }] });
    expect(sent.body.context).toBeUndefined();
    expect((await verifyChatTicket(sent.body.ticket, ticketKeys, now))?.context).toBeNull();
    expect(await activity()).toBe('working');
  });

  test('a message that starts by mentioning another person is an aside: no reply is owed, and it cannot be sent to the agent again', async () => {
    const { chat, message } = await start();
    expect((await reply(chat, message)).status).toBe(200);
    await api('GET', `/api/chats/${chat}`);
    const sent = await write(chat, '@Bob can you look at this?');
    expect(sent.status).toBe(200);
    const aside = messageOf(sent);
    expect(aside).toMatchObject({ role: 'user', aside: true, answeredBy: aside.id, mentions: [{ id: BOB, name: 'Bob' }] });
    const ticket = await verifyChatTicket(sent.body.ticket, ticketKeys, now);
    expect(ticket).toMatchObject({ act: 'send', message: aside.id });
    expect(ticket?.digest).not.toBe(textDigest('@Bob can you look at this?'));
    expect((await held.client.query<{ role: string }>('SELECT role FROM chat_messages WHERE id = $1', [aside.id])).rows[0]?.role).toBe('aside');
    expect(await activity()).toBeNull();
    expect((await api('POST', `/api/chats/${chat}/messages/${aside.id}/ticket`)).status).toBe(404);
    expect((await reply(chat, aside.id)).status).toBe(404);
    expect((await rows(chat)).at(-1)).toMatchObject({ id: aside.id, aside: true });
  });

  test('asides never fill the places that wait for the agent', async () => {
    const { chat } = await start();
    for (let n = 0; n < 24; n += 1) expect((await write(chat, `@Bob note ${String(n)}`)).status).toBe(200);
    expect((await write(chat, 'and one for the agent')).status).toBe(200);
  });

  test('only the people of the chat can be mentioned, never the writer, and mentioning the agent too makes it a message for the agent', async () => {
    const { chat } = await start('Hello', []);
    expect(messageOf(await write(chat, '@Bob are you there?'))).toMatchObject({ mentions: [] });
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    expect(messageOf(await write(chat, '@Alice note to self')).aside).toBeUndefined();
    expect(messageOf(await write(chat, '@Carol Stone hello')).aside).toBeUndefined();
    expect(messageOf(await write(chat, '@Bob look, @Emma sum it up'))).toMatchObject({ mentions: [{ id: BOB }, { id: AGENT }] });
    expect(messageOf(await write(chat, '@Bob look, @Emma sum it up')).aside).toBeUndefined();
    expect(messageOf(await write(chat, 'ask @Bob about it')).aside).toBeUndefined();
    expect(messageOf(await write(chat, '@Alice ping', BOB)).aside).toBe(true);
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization', members: [] });
    expect(messageOf(await write(chat, '@carol stone hello'))).toMatchObject({ aside: true, mentions: [{ id: CAROL, name: 'Carol Stone' }] });
  });

  test('a guest is mentionable only while seated, including in organization chats', async () => {
    const { chat } = await start();
    const guest = 'user_01GUEST';
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at, last_login_at) VALUES (${guest}, 'Chaitu !', 'guest@example.com', 'now', '2026-12-17T00:00:00Z')`);
    await held.db.execute(sql`INSERT INTO chat_members (chat, user_id, added_by, added_at, guest) VALUES (${chat}, ${guest}, ${ALICE}, ${now}, true)`);
    const expected = { aside: true, mentions: [{ id: guest, name: 'Chaitu !' }] };
    expect(messageOf(await write(chat, '@Chaitu ! hello'))).toMatchObject(expected);
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization', members: [] });
    expect(messageOf(await write(chat, '@Chaitu ! again'))).toMatchObject(expected);
    await held.db.execute(sql`DELETE FROM chat_members WHERE chat = ${chat} AND user_id = ${guest}`);
    expect(messageOf(await write(chat, '@Chaitu ! hello'))).toMatchObject({ mentions: [] });
  });

  test('the next message for the agent carries the asides written since the last one, signed into its ticket, also on Try again', async () => {
    const { chat } = await start();
    await write(chat, '@Bob before');
    const asked = await write(chat, 'first for the agent');
    expect(JSON.parse(asked.body.context as string)).toEqual([{ name: 'Alice', email: 'ice@example.com', text: '@Bob before' }]);
    await write(chat, '@Bob one');
    await api('POST', `/api/chats/${chat}/messages`, { text: '@Alice two', files: [{ name: 'plan.pdf', type: 'application/pdf', size: 10 }] }, BOB);
    const next = await write(chat, 'second for the agent', BOB);
    const context = next.body.context as string;
    expect(JSON.parse(context)).toEqual([
      { name: 'Alice', email: 'ice@example.com', text: '@Bob one' },
      { name: 'Bob', email: 'bob@example.com', text: '@Alice two\n[file: plan.pdf]' },
    ]);
    expect((await verifyChatTicket(next.body.ticket, ticketKeys, now))?.context).toBe(textDigest(context));
    const again = await api('POST', `/api/chats/${chat}/messages/${messageOf(next).id}/ticket`);
    expect(again.body.context).toBe(context);
    expect((await verifyChatTicket(again.body.ticket, ticketKeys, now))?.context).toBe(textDigest(context));
    expect((await write(chat, 'third, nothing new')).body.context).toBeUndefined();
  });

  test('only the newest eight asides travel, each cut to 2,000 characters', async () => {
    const { chat } = await start();
    for (let n = 0; n < 10; n += 1) await write(chat, `@Bob ${String(n)} ${'x'.repeat(n === 9 ? 3000 : 1)}`);
    const asides = JSON.parse((await write(chat, 'for the agent')).body.context as string) as { text: string }[];
    expect(asides.map((aside) => aside.text.slice(0, 6))).toEqual(['@Bob 2', '@Bob 3', '@Bob 4', '@Bob 5', '@Bob 6', '@Bob 7', '@Bob 8', '@Bob 9']);
    expect(asides.at(-1)?.text).toHaveLength(2000);
  });
});
