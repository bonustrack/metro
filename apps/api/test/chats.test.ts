import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { recordModelCalls } from '@metro-labs/connectors/db/model-calls';
import { textDigest, verifyChatTicket } from '@metro-labs/http/chat-ticket';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { dropAgentChats } from '../src/db/chat-agents.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const AGENT = 'agent000001';
const OTHER_AGENT = 'agent000002';
const REMOTE = 'remote00001';
const REPLY = { parts: [{ type: 'text', text: 'Hello Alice' }], state: 'done', error: null };

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = Date.parse('2026-11-27T09:00:00.000Z');
let seal: Buffer | null = randomBytes(32);
let ours: SignedAgent;
let theirs: SignedAgent;
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };
const ticketKeys = { keyFor: (kid: string) => Promise.resolve(kid === 'chat-key' ? pair.publicKey : null) };

const roles: Record<string, 'admin' | 'member'> = { [ALICE]: 'member', [BOB]: 'member', [CAROL]: 'admin' };

async function api(method: string, path: string, body?: unknown, who = ALICE, org = TEST_OWNER): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: org, role: roles[who] ?? 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const field = <T>(value: unknown, key: string): T => (value as Record<string, T>)[key] as T;

async function start(text = 'Hello there', who = ALICE): Promise<{ chat: string; message: string; ticket: string }> {
  const res = await api('POST', '/api/chats', { agent: AGENT, text }, who);
  expect(res.status).toBe(200);
  return { chat: field<string>(res.body.chat, 'id'), message: field<string>(res.body.message, 'id'), ticket: res.body.ticket as string };
}

const listed = async (who: string): Promise<string[]> => field<{ id: string }[]>((await api('GET', '/api/chats', undefined, who)).body, 'chats').map((c) => c.id);

const reply = (agent: SignedAgent, chat: string, message: string, body = REPLY, extra: Record<string, unknown> = {}): Promise<Response> =>
  agentCall({ base, host } as never, agent, '/api/agents/chats/reply', { chat, message, reply: body, ...extra }, now);

test('private tickets create no listed chat and renew only for the original member', async () => {
  const path = '/api/chats/ephemeral';
  const before = await listed(ALICE);
  const opened = await api('POST', path, { agent: AGENT });
  expect(opened.status).toBe(200);
  const { chat, ticket, renewal } = opened.body;
  expect(await verifyChatTicket(ticket, ticketKeys, now)).toMatchObject({ act: 'ephemeral', chat, user: ALICE });
  expect((await api('POST', path, { agent: AGENT, chat })).status).toBe(403);
  expect((await api('POST', path, { agent: AGENT, chat, renewal }, BOB)).status).toBe(403);
  expect((await api('POST', path, { agent: AGENT, chat, renewal })).status).toBe(200);
  expect(await listed(ALICE)).toEqual(before);
}, PGLITE_STEP_MS);

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  now = Date.parse('2026-11-27T09:00:00.000Z');
  seal = randomBytes(32);
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
  for (const [user, name] of [[ALICE, 'Alice'], [BOB, 'Bob'], [CAROL, 'Carol']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${name.toLowerCase()}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, ${roles[user] ?? 'member'}, 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  theirs = await enrolled(held.db, OTHER_AGENT, TEST_OWNER);
  await held.db.execute(sql`INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES (${REMOTE}, ${TEST_OWNER}, 'remote', NULL, 'now', 'remote')`);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('people in a chat', () => {
  test('each person shows the picture they uploaded, else the one their sign-in gave, else none', async () => {
    const uploaded = 'data:image/png;base64,iVBORw0KGgo=';
    await held.db.execute(sql`UPDATE users SET avatar = ${uploaded}, picture = 'https://lh3.googleusercontent.com/a/alice' WHERE id = ${ALICE}`);
    await held.db.execute(sql`UPDATE users SET picture = 'https://lh3.googleusercontent.com/a/carol' WHERE id = ${CAROL}`);
    const { chat } = await start('Hello');
    expect((await api('PATCH', `/api/chats/${chat}`, { members: [BOB, CAROL] })).status).toBe(200);
    const page = await api('GET', `/api/chats/${chat}`);
    const pictures = Object.fromEntries((page.body.people as { id: string; picture: string | null }[]).map((p) => [p.id, p.picture]));
    expect(pictures).toEqual({ [ALICE]: uploaded, [BOB]: null, [CAROL]: 'https://lh3.googleusercontent.com/a/carol' });
  });
});

describe('a line in the chat for who was added and removed', () => {
  const lines = async (chat: string, who = ALICE): Promise<{ role: string; author: string | null; event?: unknown }[]> =>
    ((await api('GET', `/api/chats/${chat}?events=1`, undefined, who)).body.messages as { role: string; author: string | null; event?: unknown }[]).filter((m) => m.role === 'event');

  test('names the people added and removed and who did it, and a save that changes nobody leaves no line', async () => {
    const { chat } = await start('Hello');
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    await api('PATCH', `/api/chats/${chat}`, { members: [CAROL] });
    await api('PATCH', `/api/chats/${chat}`, { title: 'Hello' });
    expect(await lines(chat)).toMatchObject([
      { author: ALICE, event: { kind: 'members', added: [BOB], removed: [] } },
      { author: ALICE, event: { kind: 'members', added: [CAROL], removed: [BOB] } },
    ]);
    expect((await api('GET', `/api/chats/${chat}`)).body.messages).toHaveLength(1);
  });

  test('a person who was removed keeps their name on the line', async () => {
    const { chat } = await start('Hello');
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    await api('PATCH', `/api/chats/${chat}`, { members: [] });
    const page = await api('GET', `/api/chats/${chat}?events=1`);
    expect(field<string[]>(page.body.chat, 'members')).toEqual([]);
    expect((page.body.people as { id: string }[]).map((p) => p.id).sort()).toEqual([ALICE, BOB]);
  });

  test('opening the chat to the organization and making it private again each leave a line', async () => {
    const { chat } = await start('Hello');
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization' });
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization' });
    await api('PATCH', `/api/chats/${chat}`, { shared: 'private' });
    expect((await lines(chat)).map((m) => m.event)).toEqual([{ kind: 'shared', shared: 'organization' }, { kind: 'shared', shared: 'private' }]);
  });
});

describe('starting a chat', () => {
  test('keeps the title and every message sealed, and hands a send ticket bound to that message and its text', async () => {
    const { chat, message, ticket } = await start('Plan the offsite in Zurich');
    const rows = await held.client.query<{ title: string; body: string }>('SELECT c.title, m.body FROM chats c JOIN chat_messages m ON m.chat = c.id');
    expect(rows.rows).toHaveLength(1);
    expect(JSON.stringify(rows.rows)).not.toContain('Zurich');
    const verified = await verifyChatTicket(ticket, ticketKeys, now);
    expect(verified).toMatchObject({ act: 'send', chat, message, agent: AGENT, organization: TEST_OWNER, user: ALICE, name: 'Alice', email: 'alice@example.com', group: false, digest: textDigest('Plan the offsite in Zurich') });
    const read = await api('GET', `/api/chats/${chat}`);
    expect(field<string>(read.body.chat, 'title')).toBe('Plan the offsite in Zurich');
    expect(await verifyChatTicket(read.body.ticket, ticketKeys, now)).toMatchObject({ act: 'view', chat, message: null });
  });

  test('people added at the start see the chat at once, and the first ticket is a group one', async () => {
    const res = await api('POST', '/api/chats', { agent: AGENT, text: 'Plan with Bob', members: [BOB] });
    expect(res.status).toBe(200);
    expect(field<string[]>(res.body.chat, 'members')).toEqual([BOB]);
    expect(await verifyChatTicket(res.body.ticket, ticketKeys, now)).toMatchObject({ group: true });
    expect(await listed(BOB)).toEqual([field<string>(res.body.chat, 'id')]);
    expect(await listed(CAROL)).toEqual([]);
    expect((await api('POST', '/api/chats', { agent: AGENT, text: 'hi', members: ['user_01STRANGER'] })).status).toBe(400);
    expect((await held.client.query('SELECT 1 FROM chats')).rows).toHaveLength(1);
  });

  test('refuses an agent without a server, an unknown agent and an empty message', async () => {
    expect((await api('POST', '/api/chats', { agent: REMOTE, text: 'hi' })).status).toBe(409);
    expect((await api('POST', '/api/chats', { agent: 'nobody00000', text: 'hi' })).status).toBe(404);
    expect((await api('POST', '/api/chats', { agent: AGENT, text: '   ' })).status).toBe(400);
  });

  test('answers 503, never a plaintext row, without METRO_CONNECTORS_KEY', async () => {
    seal = null;
    const res = await api('POST', '/api/chats', { agent: AGENT, text: 'hi' });
    expect(res.status).toBe(503);
    expect((await held.client.query('SELECT 1 FROM chats')).rows).toHaveLength(0);
  });
});

describe('who sees and changes a chat', () => {
  test('a private chat is the starter’s alone until they add someone or open it to the organization', async () => {
    const { chat } = await start();
    expect(await listed(BOB)).toEqual([]);
    expect((await api('GET', `/api/chats/${chat}`, undefined, BOB)).status).toBe(404);
    expect((await api('POST', `/api/chats/${chat}/messages`, { text: 'me too' }, BOB)).status).toBe(404);
    expect((await api('PATCH', `/api/chats/${chat}`, { members: [BOB] })).status).toBe(200);
    expect(await listed(BOB)).toEqual([chat]);
    expect(await listed(CAROL)).toEqual([]);
    expect((await api('PATCH', `/api/chats/${chat}`, { shared: 'organization', members: [] })).status).toBe(200);
    expect(await listed(CAROL)).toEqual([chat]);
    expect((await api('GET', '/api/chats', undefined, ALICE, TEST_STRANGER)).body.chats).toEqual([]);
  });

  test('a person added writes and gets a group ticket, but only the starter or an admin renames, shares or deletes', async () => {
    const { chat, message } = await start();
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    expect((await reply(ours, chat, message)).status).toBe(200);
    const posted = await api('POST', `/api/chats/${chat}/messages`, { text: 'Bob here' }, BOB);
    expect(posted.status).toBe(200);
    expect(await verifyChatTicket(posted.body.ticket, ticketKeys, now)).toMatchObject({ user: BOB, author: BOB, name: 'Bob', group: true });
    expect((await api('PATCH', `/api/chats/${chat}`, { title: 'Mine now' }, BOB)).status).toBe(403);
    expect((await api('DELETE', `/api/chats/${chat}`, undefined, BOB)).status).toBe(403);
    expect((await api('PATCH', `/api/chats/${chat}`, { title: 'Renamed by admin' }, CAROL)).status).toBe(404);
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization' });
    expect((await api('PATCH', `/api/chats/${chat}`, { title: 'Renamed by admin' }, CAROL)).status).toBe(200);
    expect((await api('DELETE', `/api/chats/${chat}`, undefined, CAROL)).status).toBe(200);
    expect((await held.client.query('SELECT 1 FROM chat_messages')).rows).toHaveLength(0);
  });

  test('only members of the organization can be added', async () => {
    const { chat } = await start();
    expect((await api('PATCH', `/api/chats/${chat}`, { members: ['user_01STRANGER'] })).status).toBe(400);
  });

  test('a person who left the organization never blocks a later change, and is dropped from the chat by it', async () => {
    const { chat } = await start();
    expect((await api('PATCH', `/api/chats/${chat}`, { members: [BOB] })).status).toBe(200);
    await held.db.execute(sql`DELETE FROM memberships WHERE user_id = ${BOB}`);
    const changed = await api('PATCH', `/api/chats/${chat}`, { shared: 'organization', members: [BOB] });
    expect(changed.status).toBe(200);
    expect(field<string[]>(changed.body.chat, 'members')).toEqual([]);
    expect((await api('PATCH', `/api/chats/${chat}`, { members: [BOB] })).status).toBe(400);
    expect((await api('PATCH', `/api/chats/${chat}`, { members: ['user_01STRANGER'] })).status).toBe(400);
  });

  test('a pinned chat stays in the list however many newer chats there are', async () => {
    const { chat } = await start('The old one');
    expect((await api('PUT', `/api/chats/${chat}/pin`)).status).toBe(200);
    await held.db.execute(
      sql`INSERT INTO chats (id, owner, agent, created_by, title, shared, created_at, updated_at) SELECT lpad(n::text, 11, 'n'), ${TEST_OWNER}, ${AGENT}, ${ALICE}, 'x', 'private', ${now}::bigint + n, ${now}::bigint + n FROM generate_series(1, 250) AS n`,
    );
    const chats = field<{ id: string; pinned: boolean }[]>((await api('GET', '/api/chats')).body, 'chats');
    expect(chats).toHaveLength(200);
    expect(chats[0]).toMatchObject({ id: chat, pinned: true });
  });

  test('the titles for the search reach past the list, with only what a result shows, and leave out the chat of a routine run', async () => {
    const old = (await start('Plan the offsite in Zurich')).chat;
    expect((await api('PUT', `/api/chats/${old}/tags`, { project: 'Travel' })).status).toBe(200);
    const updatedAt = field<{ updatedAt: number }[]>((await api('GET', '/api/chats')).body, 'chats')[0]?.updatedAt;
    await held.db.execute(
      sql`INSERT INTO chats (id, owner, agent, created_by, title, shared, created_at, updated_at) SELECT lpad(n::text, 11, 'n'), ${TEST_OWNER}, ${AGENT}, ${ALICE}, 'x', 'private', ${now}::bigint + n, ${now}::bigint + n FROM generate_series(1, 250) AS n`,
    );
    await held.db.execute(sql`INSERT INTO routines (id, owner, agent, created_by, title, prompt, rule, created_at, updated_at) VALUES ('routine0001', ${TEST_OWNER}, ${AGENT}, ${ALICE}, 'x', 'x', 'x', 0, 0)`);
    await held.db.execute(sql`INSERT INTO routine_runs (chat, routine, at, state) VALUES (${'n'.repeat(8) + '250'}, 'routine0001', 0, 'done')`);
    expect(await listed(ALICE)).not.toContain(old);
    const titles = field<{ id: string }[]>((await api('GET', '/api/chats/titles')).body, 'chats');
    expect(titles).toHaveLength(250);
    expect(titles.map((chat) => chat.id)).not.toContain('n'.repeat(8) + '250');
    expect(titles.at(-1)).toEqual({ id: old, agent: AGENT, title: 'Plan the offsite in Zurich', project: 'Travel', updatedAt } as never);
  });

  test('a pin belongs to the person who pinned', async () => {
    const { chat } = await start();
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization' });
    expect((await api('PUT', `/api/chats/${chat}/pin`, undefined, BOB)).status).toBe(200);
    const pinned = async (who: string): Promise<boolean> => field<{ pinned: boolean }[]>((await api('GET', '/api/chats', undefined, who)).body, 'chats')[0]?.pinned ?? false;
    expect(await pinned(BOB)).toBe(true);
    expect(await pinned(ALICE)).toBe(false);
  });

  test('pinned chats keep the order their person gave them, and a new pin goes first', async () => {
    const [a, b, c] = [(await start('A')).chat, (await start('B')).chat, (await start('C')).chat];
    for (const chat of [a, b, c]) expect((await api('PUT', `/api/chats/${chat}/pin`)).status).toBe(200);
    const order = async (): Promise<string[]> => field<{ id: string; pinned: boolean }[]>((await api('GET', '/api/chats')).body, 'chats').filter((one) => one.pinned).map((one) => one.id);
    expect(await order()).toEqual([c, b, a]);
    expect((await api('PUT', '/api/chats/pins', { chats: [a, c, b] })).status).toBe(200);
    expect(await order()).toEqual([a, c, b]);
    const d = (await start('D')).chat;
    expect((await api('PUT', `/api/chats/${d}/pin`)).status).toBe(200);
    expect(await order()).toEqual([d, a, c, b]);
    for (const bad of [{ chats: [a, a] }, { chats: ['nope'] }, {}]) expect((await api('PUT', '/api/chats/pins', bad)).status).toBe(400);
  });

  test('moving the agent to another organization drops its chats', async () => {
    const { chat } = await start();
    await dropAgentChats(held.db, AGENT);
    expect((await api('GET', `/api/chats/${chat}`)).status).toBe(404);
  });
});

describe('the agent’s reply', () => {
  test('only the chat’s own agent can keep a reply, sealed, once per message', async () => {
    const { chat, message } = await start('What is 2+2?');
    expect((await reply(theirs, chat, message)).status).toBe(404);
    expect((await reply(ours, chat, message)).status).toBe(200);
    now += 1_000;
    expect((await reply(ours, chat, message, { parts: [{ type: 'text', text: 'Four' }], state: 'done', error: null })).status).toBe(200);
    const page = await api('GET', `/api/chats/${chat}`);
    const messages = page.body.messages as { role: string; replyTo: string | null; reply: unknown }[];
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.replyTo).toBe(message);
    expect(messages[1]?.reply).toEqual({ parts: [{ type: 'text', text: 'Four' }], state: 'done', error: null });
    expect(JSON.stringify((await held.client.query('SELECT body FROM chat_messages')).rows)).not.toContain('Four');
    expect((await api('POST', `/api/chats/${chat}/messages/${message}/ticket`)).status).toBe(409);
  });

  test('a reply that is not a chat reply is refused', async () => {
    const { chat, message } = await start();
    expect((await reply(ours, chat, message, { parts: [{ type: 'nope' }], state: 'done', error: null } as never)).status).toBe(400);
  });

  test('a message with no reply gets a fresh send ticket for the same text', async () => {
    const { chat, message } = await start('Try again please');
    const again = await api('POST', `/api/chats/${chat}/messages/${message}/ticket`);
    expect(await verifyChatTicket(again.body.ticket, ticketKeys, now)).toMatchObject({ message, digest: textDigest('Try again please') });
  });

  test('a message sent again in a shared chat still carries its author’s name, not the name of who pressed Try again', async () => {
    const { chat, message } = await start();
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    expect((await reply(ours, chat, message)).status).toBe(200);
    const bobs = await api('POST', `/api/chats/${chat}/messages`, { text: 'from Bob' }, BOB);
    const again = await api('POST', `/api/chats/${chat}/messages/${field<string>(bobs.body.message, 'id')}/ticket`);
    expect(await verifyChatTicket(again.body.ticket, ticketKeys, now)).toMatchObject({ user: ALICE, author: BOB, name: 'Bob', email: 'bob@example.com', group: true });
  });

  test('a chat page answers its newest messages within a size budget, and a person can start at most 5,000 chats', async () => {
    const { chat } = await start();
    await held.db.execute(
      sql`INSERT INTO chat_messages (id, chat, seq, role, author, reply_to, body, at) SELECT lpad(n::text, 11, 'm'), ${chat}, n + 1, 'user', ${ALICE}, NULL, repeat('x', 1000000), ${now}::bigint + n FROM generate_series(1, 6) AS n`,
    );
    const page = await api('GET', `/api/chats/${chat}`);
    expect((page.body.messages as { seq: number }[]).map((m) => m.seq)).toEqual([4, 5, 6, 7]);
    await held.db.execute(
      sql`INSERT INTO chats (id, owner, agent, created_by, title, shared, created_at, updated_at) SELECT lpad(n::text, 11, 'c'), ${TEST_OWNER}, ${AGENT}, ${ALICE}, 'x', 'private', ${now}::bigint, ${now}::bigint FROM generate_series(1, 4999) AS n`,
    );
    const refused = await api('POST', '/api/chats', { agent: AGENT, text: 'one more' });
    expect(refused).toEqual({ status: 409, body: { error: 'You have 5000 chats in this organization. Delete some to start a new one.' } });
    expect((await api('POST', '/api/chats', { agent: AGENT, text: 'mine' }, BOB)).status).toBe(200);
  });

  test('the list says a chat is working while its last message waits, then that a reply is new for each person until they open it', async () => {
    const { chat, message } = await start();
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    const activity = async (who: string): Promise<unknown> => field<{ activity: unknown }[]>((await api('GET', '/api/chats', undefined, who)).body, 'chats')[0]?.activity;
    expect(await activity(ALICE)).toBe('working');
    expect(await activity(BOB)).toBe('working');
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect(await activity(ALICE)).toBe('unread');
    expect(await activity(BOB)).toBe('unread');
    expect(field<string | null>((await api('GET', `/api/chats/${chat}`)).body.chat, 'activity')).toBeNull();
    expect(await activity(ALICE)).toBeNull();
    expect(await activity(BOB)).toBe('unread');
    const second = await api('POST', `/api/chats/${chat}/messages`, { text: 'And then?' }, BOB);
    expect(field<string>(second.body.message, 'id')).toBeString();
    expect(await activity(ALICE)).toBe('working');
    now += 131 * 60_000;
    expect(await activity(ALICE)).toBeNull();
    expect((await api('POST', `/api/chats/${chat}/messages/${field<string>(second.body.message, 'id')}/ticket`)).status).toBe(200);
    expect(await activity(ALICE)).toBe('working');
  });

  test('a reply nobody opened stays new when someone else writes after it', async () => {
    const { chat, message } = await start();
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect((await api('POST', `/api/chats/${chat}/messages`, { text: 'And then?' }, BOB)).status).toBe(200);
    const activity = async (): Promise<unknown> => field<{ activity: unknown }[]>((await api('GET', '/api/chats')).body, 'chats')[0]?.activity;
    expect(await activity()).toBe('unread');
    expect((await api('GET', `/api/chats/${chat}`)).status).toBe(200);
    expect(await activity()).toBe('working');
  });

  test('a read made while the page is hidden marks nothing read', async () => {
    const { chat, message } = await start();
    expect((await reply(ours, chat, message)).status).toBe(200);
    const listed = async (): Promise<unknown> => field<{ activity: unknown }[]>((await api('GET', '/api/chats')).body, 'chats')[0]?.activity;
    const hidden = await api('GET', `/api/chats/${chat}?seen=0`);
    expect(field<string | null>(hidden.body.chat, 'activity')).toBe('unread');
    expect(await listed()).toBe('unread');
    expect((await api('GET', `/api/chats/${chat}`)).status).toBe(200);
    expect(await listed()).toBeNull();
  });

  test('a person marks a chat as unread, for them alone, until they open it or mark it as read', async () => {
    const { chat, message } = await start();
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    const activity = async (who = ALICE): Promise<unknown> => field<{ activity: unknown }[]>((await api('GET', '/api/chats', undefined, who)).body, 'chats')[0]?.activity;
    const mark = (method: string, who = ALICE): Promise<{ status: number; body: Record<string, unknown> }> => api(method, `/api/chats/${chat}/unread`, undefined, who);
    expect(await mark('PUT')).toEqual({ status: 200, body: { unread: true } });
    expect(await activity()).toBe('unread');
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect(await mark('DELETE', BOB)).toEqual({ status: 200, body: { unread: false } });
    expect(await activity(BOB)).toBeNull();
    expect((await api('GET', `/api/chats/${chat}`)).status).toBe(200);
    expect(await activity()).toBeNull();
    expect(await mark('PUT')).toEqual({ status: 200, body: { unread: true } });
    expect(await mark('PUT')).toEqual({ status: 200, body: { unread: true } });
    expect(await activity()).toBe('unread');
    expect(await activity(BOB)).toBeNull();
    const hidden = await api('GET', `/api/chats/${chat}?seen=0`);
    expect(field<string | null>(hidden.body.chat, 'activity')).toBe('unread');
    expect(await activity()).toBe('unread');
    expect(await mark('DELETE')).toEqual({ status: 200, body: { unread: false } });
    expect(await activity()).toBeNull();
    expect(await mark('PUT')).toEqual({ status: 200, body: { unread: true } });
    expect(field<string | null>((await api('GET', `/api/chats/${chat}`)).body.chat, 'activity')).toBeNull();
    expect(await activity()).toBeNull();
    const mine = await start('Only mine');
    expect(await mark('PUT', BOB)).toEqual({ status: 200, body: { unread: true } });
    expect((await api('PUT', `/api/chats/${mine.chat}/unread`, undefined, BOB)).status).toBe(404);
    expect((await api('DELETE', `/api/chats/${mine.chat}/unread`, undefined, BOB)).status).toBe(404);
    expect((await api('PUT', '/api/chats/nothing0000/unread')).status).toBe(404);
    expect((await api('POST', `/api/chats/${chat}/unread`)).status).toBe(405);
  });

  test('where a person reads a chat is theirs alone, comes with every read without changing the revision, and names only a message of that chat', async () => {
    const { chat, message } = await start();
    const other = await start('Another chat');
    const place = async (who = ALICE): Promise<unknown> => (await api('GET', `/api/chats/${chat}`, undefined, who)).body.place;
    const put = (body: unknown, who = ALICE): Promise<{ status: number; body: Record<string, unknown> }> => api('PUT', `/api/chats/${chat}/place`, body, who);
    expect(await place()).toBeNull();
    expect((await put({ message }, BOB)).status).toBe(404);
    expect((await api('PATCH', `/api/chats/${chat}`, { shared: 'organization' })).status).toBe(200);
    const rev = field<string>((await api('GET', `/api/chats/${chat}?events=1`)).body, 'rev');
    expect((await put({ message, part: 250 })).body).toEqual({ place: { message, part: 250 } });
    expect(await place()).toEqual({ message, part: 250 });
    expect(await place(BOB)).toBeNull();
    expect((await put({ message }, BOB)).status).toBe(200);
    expect(await place(BOB)).toEqual({ message, part: 0 });
    expect((await api('GET', `/api/chats/${chat}?events=1&known=${rev}`)).body).toMatchObject({ same: true, rev, place: { message, part: 250 } });
    for (const bad of [{}, { message: 'nope' }, { message, part: 1001 }, { message, part: -1 }, { message, part: 0.5 }, { message, part: '1' }, { message: other.message }]) expect((await put(bad)).status).toBe(400);
    expect(await place()).toEqual({ message, part: 250 });
    expect((await put({ message: null })).body).toEqual({ place: null });
    expect(await place()).toBeNull();
    expect(await place(BOB)).toEqual({ message, part: 0 });
  });

  test('a read that names what the page already has gets only a fresh ticket until something changes', async () => {
    const { chat, message } = await start();
    const first = await api('GET', `/api/chats/${chat}?events=1`);
    const rev = field<string>(first.body, 'rev');
    expect(rev).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const same = await api('GET', `/api/chats/${chat}?events=1&known=${rev}`);
    expect(same.status).toBe(200);
    expect(Object.keys(same.body).sort()).toEqual(['place', 'rev', 'same', 'ticket']);
    expect(same.body.same).toBe(true);
    expect(same.body.rev).toBe(rev);
    expect(typeof same.body.ticket).toBe('string');
    expect((await api('GET', `/api/chats/${chat}?events=1&known=${rev}`, undefined, BOB)).status).toBe(404);
    expect((await reply(ours, chat, message)).status).toBe(200);
    const moved = await api('GET', `/api/chats/${chat}?events=1&known=${rev}`);
    expect(moved.body.same).toBeUndefined();
    expect(field<unknown[]>(moved.body, 'messages')).toHaveLength(2);
    expect(field<string>(moved.body, 'rev')).not.toBe(rev);
    const wrong = await api('GET', `/api/chats/${chat}?events=1&known=nope`);
    expect(field<unknown[]>(wrong.body, 'messages')).toHaveLength(2);
  });

  test('a chat page names the models that answered in it, and a new model changes what the page has', async () => {
    const { chat } = await start();
    const first = await api('GET', `/api/chats/${chat}?events=1`);
    expect(first.body.models).toEqual([]);
    const call = { owner: TEST_OWNER, agent: AGENT, userId: null, origin: 'box', token: null, lane: 'workers', kind: 'subagent', connection: 'conn0000001', provider: 'codex', model: 'gpt-6.3-astra', attempt: 0, outcome: 'ok', status: 200, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, costMicros: null, ms: 5, firstTokenMs: 1, at: now, effort: null, chat, worker: 'w1', parent: null };
    await recordModelCalls(held.db, [{ ...call, id: 'call0000001' }, { ...call, id: 'call0000002' }, { ...call, id: 'call0000003', chat: null }]);
    const moved = await api('GET', `/api/chats/${chat}?events=1&known=${field<string>(first.body, 'rev')}`);
    expect(moved.body.same).toBeUndefined();
    expect(moved.body.models).toEqual([{ worker: 'w1', parent: null, connection: 'conn0000001', provider: 'codex', model: 'gpt-6.3-astra', calls: 2, tokens: 4, micros: 0 }]);
    expect(moved.body.spend).toBeNull();
  });

  test('each reply names the models of the main thread that answered it, once the calls had time to be recorded', async () => {
    const { chat, message } = await start();
    const asked = now;
    now += 5_000;
    const kept = (await (await reply(ours, chat, message)).json()) as { id: string };
    const call = { owner: TEST_OWNER, agent: AGENT, userId: null, origin: 'box', token: null, lane: 'main', kind: 'main', connection: 'conn0000002', provider: 'anthropic', model: 'claude-opus-5-5', attempt: 0, outcome: 'ok', status: 200, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, costMicros: null, ms: 5, firstTokenMs: 1, at: asked + 1_000, effort: null, chat, worker: null, parent: null };
    await recordModelCalls(held.db, [
      { ...call, id: 'call0000001' },
      { ...call, id: 'call0000002', connection: 'conn0000001', provider: 'codex', model: 'gpt-6.3-astra', outcome: 'rate_limited', status: 429, at: asked + 500 },
      { ...call, id: 'call0000003', lane: 'workers', kind: 'subagent', worker: 'w1', model: 'a-worker' },
      { ...call, id: 'call0000004', at: asked - 1, model: 'before-the-message' },
      { ...call, id: 'call0000005', at: asked + 2_000, held: JSON.stringify([{ model: 'gpt-6.3-astra', connection: 'conn0000001', until: asked + 3_600_000, kind: 'limit' }]) },
    ]);
    const fresh = await api('GET', `/api/chats/${chat}?events=1`);
    expect(fresh.body.replyModels).toEqual([]);
    now += 10_000;
    const settled = await api('GET', `/api/chats/${chat}?events=1&known=${field<string>(fresh.body, 'rev')}`);
    expect(settled.body.same).toBeUndefined();
    expect(settled.body.replyModels).toEqual([{ message: kept.id, used: [{ model: 'claude-opus-5-5', connection: 'conn0000002' }], limited: ['gpt-6.3-astra'], held: [{ model: 'gpt-6.3-astra', until: asked + 3_600_000, kind: 'limit' }] }]);
  });

  test('an image keeps the sides the page measured, never a blur it sent, and the ticket carries neither', async () => {
    const created = await api('POST', '/api/chats', { agent: AGENT, text: '', files: [{ name: 'a.png', type: 'image/png', size: 12, width: 640, height: 480, preview: 'data:image/png;base64,AAAA' }] });
    const read = await api('GET', `/api/chats/${(created.body.chat as { id: string }).id}`);
    const [kept] = (read.body.messages as { files: Record<string, unknown>[] }[])[0]?.files ?? [];
    expect(kept).toEqual({ id: expect.any(String), name: 'a.png', type: 'image/png', size: 12, width: 640, height: 480 });
    expect((await verifyChatTicket(created.body.ticket, ticketKeys, now))?.files).toEqual([{ id: kept?.id as string, name: 'a.png', type: 'image/png', size: 12 }]);
  });

  test('a message carries up to five files: ids from metro.box, sealed with the message, signed into the send ticket and the retry ticket', async () => {
    const created = await api('POST', '/api/chats', { agent: AGENT, text: '', files: [{ name: 'Quarterly plan.pdf', type: 'application/pdf', size: 1200 }] });
    expect(created.status).toBe(200);
    expect(field<string>(created.body.chat, 'title')).toBe('Quarterly plan.pdf');
    const [file] = field<{ id: string; name: string; type: string; size: number }[]>(created.body.message, 'files');
    expect(file).toMatchObject({ name: 'Quarterly plan.pdf', type: 'application/pdf', size: 1200 });
    expect(file?.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(await verifyChatTicket(created.body.ticket, ticketKeys, now)).toMatchObject({ files: [file], digest: textDigest('') });
    expect(JSON.stringify((await held.client.query('SELECT title, body FROM chats c JOIN chat_messages m ON m.chat = c.id')).rows)).not.toContain('Quarterly');
    const chat = field<string>(created.body.chat, 'id');
    const read = await api('GET', `/api/chats/${chat}`);
    expect((read.body.messages as { files: unknown[] }[])[0]?.files).toEqual([file]);
    const again = await api('POST', `/api/chats/${chat}/messages/${field<string>(created.body.message, 'id')}/ticket`);
    expect(await verifyChatTicket(again.body.ticket, ticketKeys, now)).toMatchObject({ files: [file] });
    expect((await reply(ours, chat, field<string>(created.body.message, 'id'))).status).toBe(200);
    const posted = await api('POST', `/api/chats/${chat}/messages`, { text: 'And this', files: [{ name: '../../etc/x.png', type: 'IMAGE/PNG', size: 3 }] });
    expect(field<{ name: string; type: string }[]>(posted.body.message, 'files')[0]).toMatchObject({ name: '.. .. etc x.png', type: 'image/png' });
  });

  test('a message keeps the model it was sent with, sealed with it, and a bad one is left out', async () => {
    const astra = { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex', connection: 'conn0000001' };
    const created = await api('POST', '/api/chats', { agent: AGENT, text: 'Hello', model: { ...astra, name: ' GPT-6.3-Astra ' } });
    expect(field<unknown>(created.body.message, 'model')).toEqual(astra);
    expect(JSON.stringify((await held.client.query('SELECT body FROM chat_messages')).rows).toLowerCase()).not.toContain('astra');
    const chat = field<string>(created.body.chat, 'id');
    expect((await reply(ours, chat, field<string>(created.body.message, 'id'))).status).toBe(200);
    const opus = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' };
    const next = await api('POST', `/api/chats/${chat}/messages`, { text: 'Again', model: opus });
    expect((await reply(ours, chat, field<string>(next.body.message, 'id'))).status).toBe(200);
    for (const model of [{ id: 'x', name: 'x'.repeat(200) }, 'GPT-6.3-Astra', { id: 'two words', name: 'GPT' }]) {
      const plain = await api('POST', `/api/chats/${chat}/messages`, { text: 'No model', model });
      expect(plain.status).toBe(200);
      expect((await reply(ours, chat, field<string>(plain.body.message, 'id'))).status).toBe(200);
    }
    const read = await api('GET', `/api/chats/${chat}`);
    expect((read.body.messages as { role: string; model?: unknown }[]).filter((one) => one.role === 'user').map((one) => one.model)).toEqual([astra, opus, null, null, null]);
  });

  test('files are refused when they are too many, too big, nameless or not a list, and a message needs text or a file', async () => {
    const one = { name: 'a.txt', type: 'text/plain', size: 1 };
    for (const files of [Array.from({ length: 6 }, () => one), [{ ...one, size: 64 * 1024 * 1024 + 1 }], [{ ...one, name: '  ' }], 'a.txt', [{ ...one, size: -1 }]])
      expect((await api('POST', '/api/chats', { agent: AGENT, text: 'hi', files })).status).toBe(400);
    expect((await api('POST', '/api/chats', { agent: AGENT, text: ' ', files: [] })).status).toBe(400);
    expect((await held.client.query('SELECT 1 FROM chats')).rows).toHaveLength(0);
  });

  test('a ticket marks an admin of the organization, and Try again keeps the author’s role, not the role of who pressed it', async () => {
    const mine = await start('From a member');
    expect(await verifyChatTicket(mine.ticket, ticketKeys, now)).toMatchObject({ user: ALICE, admin: false });
    const admins = await api('POST', '/api/chats', { agent: AGENT, text: 'From an admin' }, CAROL);
    expect(await verifyChatTicket(admins.body.ticket, ticketKeys, now)).toMatchObject({ user: CAROL, admin: true });
    await api('PATCH', `/api/chats/${mine.chat}`, { shared: 'organization' });
    const again = await api('POST', `/api/chats/${mine.chat}/messages/${mine.message}/ticket`, undefined, CAROL);
    expect(await verifyChatTicket(again.body.ticket, ticketKeys, now)).toMatchObject({ name: 'Alice', admin: false });
    const chat = field<string>(admins.body.chat, 'id');
    await api('PATCH', `/api/chats/${chat}`, { shared: 'organization' }, CAROL);
    const theirs = await api('POST', `/api/chats/${chat}/messages/${field<string>(admins.body.message, 'id')}/ticket`);
    expect(await verifyChatTicket(theirs.body.ticket, ticketKeys, now)).toMatchObject({ user: ALICE, name: 'Carol', admin: true });
  });

  test('a chat sealed with another key reads as unreadable, never as an empty message', async () => {
    const { chat, message } = await start('Secret plans');
    expect((await reply(ours, chat, message)).status).toBe(200);
    seal = randomBytes(32);
    const page = await api('GET', `/api/chats/${chat}`);
    const messages = page.body.messages as { text: string | null; reply: unknown }[];
    expect(field<string>(page.body.chat, 'title')).toBe('This title could not be read.');
    expect(messages[0]?.text).toBeNull();
    expect(messages[1]?.reply).toEqual({ parts: [], state: 'error', error: 'This reply could not be read.' });
    const second = await api('POST', `/api/chats/${chat}/messages`, { text: 'Another one' });
    seal = randomBytes(32);
    const retried = await api('POST', `/api/chats/${chat}/messages/${field<string>(second.body.message, 'id')}/ticket`);
    expect(retried).toEqual({ status: 409, body: { error: 'This message could not be read, so it cannot be sent again.' } });
  });
});

describe('messages sent while the agent answers', () => {
  interface Row {
    id: string;
    role: string;
    replyTo: string | null;
    answeredBy: string | null;
  }
  const rows = async (chat: string, who = ALICE): Promise<Row[]> => (await api('GET', `/api/chats/${chat}`, undefined, who)).body.messages as Row[];
  const activity = async (who = ALICE): Promise<unknown> => field<{ activity: unknown }[]>((await api('GET', '/api/chats', undefined, who)).body, 'chats')[0]?.activity;
  const write = async (chat: string, text: string, who = ALICE): Promise<string> => {
    const res = await api('POST', `/api/chats/${chat}/messages`, { text }, who);
    expect(res.status).toBe(200);
    return field<string>(res.body.message, 'id');
  };
  const retry = async (chat: string, message: string): Promise<number> => (await api('POST', `/api/chats/${chat}/messages/${message}/ticket`)).status;

  test('are kept in order, each with its own send ticket, and one reply answers all of them', async () => {
    const { chat, message } = await start();
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    const bobs = await api('POST', `/api/chats/${chat}/messages`, { text: 'me too' }, BOB);
    expect(bobs.status).toBe(200);
    const two = field<string>(bobs.body.message, 'id');
    expect(await verifyChatTicket(bobs.body.ticket, ticketKeys, now)).toMatchObject({ message: two, user: BOB, digest: textDigest('me too') });
    const three = await write(chat, 'and me');
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect(await activity(BOB)).toBe('unread');
    expect(await retry(chat, two)).toBe(200);
    expect((await reply(ours, chat, three, REPLY, { answers: [two, three] })).status).toBe(200);
    const [first, second, third, answer, batch] = await rows(chat);
    expect([first?.id, second?.id, third?.id, answer?.role, batch?.role]).toEqual([message, two, three, 'assistant', 'assistant']);
    expect(answer).toMatchObject({ replyTo: message, answeredBy: null });
    expect(batch).toMatchObject({ replyTo: three, answeredBy: null });
    expect([first?.answeredBy, second?.answeredBy, third?.answeredBy]).toEqual([answer?.id, batch?.id, batch?.id]);
    for (const id of [message, two, three]) expect(await retry(chat, id)).toBe(409);
    expect(await activity(BOB)).toBe('unread');
    expect((await reply(ours, chat, three, { ...REPLY, parts: [{ type: 'text', text: 'Again' }] }, { answers: [two, three] })).status).toBe(200);
    expect((await rows(chat)).filter((m) => m.role === 'assistant')).toHaveLength(2);
  });

  test('a stopped reply that names the messages its stop dropped answers them, so the chat does not look busy', async () => {
    const { chat, message } = await start();
    const two = await write(chat, 'two');
    const three = await write(chat, 'three');
    expect(await activity()).toBe('working');
    expect((await reply(ours, chat, message, { parts: [], state: 'stopped', error: null }, { answers: [message, two, three] })).status).toBe(200);
    expect(await activity()).toBe('unread');
    const [answer] = (await rows(chat)).filter((m) => m.role === 'assistant');
    expect((await rows(chat)).filter((m) => m.role === 'user').map((m) => m.answeredBy)).toEqual([answer?.id, answer?.id, answer?.id]);
    expect(await retry(chat, three)).toBe(409);
  });

  test('a message the agent never got (the box restarted while it waited) stays open for Try again, and a later reply answers only what it names', async () => {
    const { chat, message } = await start();
    const dropped = await write(chat, 'forgotten by a restart');
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect(await activity()).toBe('unread');
    const later = await write(chat, 'something else');
    expect((await reply(ours, chat, later)).status).toBe(200);
    expect(await retry(chat, dropped)).toBe(200);
    expect(await retry(chat, later)).toBe(409);
    expect(await activity()).toBe('unread');
    const answered = Object.fromEntries((await rows(chat)).map((m) => [m.id, m.answeredBy]));
    expect(answered[dropped]).toBeNull();
    expect(answered[later]).toBeString();
  });

  test('a reply sent in another order than the chat still answers every message it names', async () => {
    const { chat, message } = await start();
    const two = await write(chat, 'two');
    const three = await write(chat, 'three');
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect((await reply(ours, chat, two, REPLY, { answers: [three, two] })).status).toBe(200);
    expect(await retry(chat, three)).toBe(409);
    expect(await activity()).toBe('unread');
  });

  test('at most 21 wait for the agent at once, two racing for the last place cannot both land, and a reply lets more in', async () => {
    const { chat, message } = await start();
    await held.db.execute(
      sql`INSERT INTO chat_messages (id, chat, seq, role, author, reply_to, body, at) SELECT lpad(n::text, 11, 'w'), ${chat}, n, 'user', ${ALICE}, NULL, 'x', ${now}::bigint + n FROM generate_series(2, 20) AS n`,
    );
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    const both = await Promise.all([api('POST', `/api/chats/${chat}/messages`, { text: 'first' }), api('POST', `/api/chats/${chat}/messages`, { text: 'second' }, BOB)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await held.client.query(`SELECT count(*)::int AS n FROM chat_messages WHERE chat = '${chat}' AND role <> 'event'`)).rows).toEqual([{ n: 21 }]);
    const refused = await api('POST', `/api/chats/${chat}/messages`, { text: 'one more' });
    expect(refused).toEqual({ status: 409, body: { error: '21 messages already wait for the agent in this chat. Wait for its reply, or use Try again on one of them.' } });
    expect((await reply(ours, chat, message)).status).toBe(200);
    expect(await write(chat, 'now it fits')).toBeString();
  });

  test('a reply saved before answered_by existed still answers its message', async () => {
    const { chat, message } = await start();
    await held.db.execute(sql`INSERT INTO chat_messages (id, chat, seq, role, author, reply_to, body, at) VALUES ('oldreply000', ${chat}, 2, 'assistant', NULL, ${message}, 'x', ${now})`);
    expect(await activity()).toBe('unread');
    expect(await retry(chat, message)).toBe(409);
    expect((await rows(chat))[0]?.answeredBy).toBe('oldreply000');
  });

  test('a reply naming a message that is not a person’s message of this chat is refused, and keeps nothing', async () => {
    const { chat, message } = await start();
    const other = await start('Another chat');
    expect((await reply(ours, chat, message, REPLY, { answers: [other.message] })).status).toBe(404);
    expect((await reply(ours, chat, message, REPLY, { answers: 'all' })).status).toBe(400);
    expect((await reply(ours, chat, message, REPLY, { answers: ['not an id'] })).status).toBe(400);
    expect((await reply(ours, chat, message, REPLY, { answers: Array.from({ length: 41 }, (_, n) => `${String(n).padStart(11, 'a')}`) })).status).toBe(400);
    expect((await held.client.query("SELECT 1 FROM chat_messages WHERE role = 'assistant' OR answered_by IS NOT NULL")).rows).toHaveLength(0);
    expect((await reply(ours, chat, message)).status).toBe(200);
    const [answer] = (await rows(chat)).filter((m) => m.role === 'assistant');
    expect((await reply(ours, chat, message, REPLY, { answers: [answer?.id] })).status).toBe(404);
  });
});
