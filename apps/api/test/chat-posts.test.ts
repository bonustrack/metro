import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleAgentChatsRequest, POSTS_PER_HOUR, RENAMES_PER_HOUR, WORKERS_HOLD_MS, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const AGENT = 'agent000001';
const OTHER_AGENT = 'agent000002';
const POST = { parts: [{ type: 'text', text: 'The worker moved 42 rows.' }], state: 'done', error: null };
const START = Date.parse('2026-12-03T09:00:00.000Z');

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = START;
let ours: SignedAgent;
let theirs: SignedAgent;
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const field = <T>(value: unknown, key: string): T => (value as Record<string, T>)[key] as T;

async function start(text = 'Move the tracker'): Promise<{ chat: string; message: string }> {
  const res = await api('POST', '/api/chats', { agent: AGENT, text });
  return { chat: field<string>(res.body.chat, 'id'), message: field<string>(res.body.message, 'id') };
}

const post = (agent: SignedAgent, body: Record<string, unknown>): Promise<Response> => agentCall({ base, host } as never, agent, '/api/agents/chats/post', body, now);

const reply = (agent: SignedAgent, chat: string, message: string): Promise<Response> =>
  agentCall({ base, host } as never, agent, '/api/agents/chats/reply', { chat, message, reply: { parts: [{ type: 'text', text: 'I started a worker.' }], state: 'done', error: null } }, now);

interface Shown {
  id: string;
  role: string;
  author?: string | null;
  event?: unknown;
  replyTo: string | null;
  answeredBy: string | null;
  reply: unknown;
}

const messagesOf = async (chat: string): Promise<Shown[]> => (await api('GET', `/api/chats/${chat}`)).body.messages as Shown[];

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => randomBytes(32), signer: () => signer, now: () => now };
  const sealKey = randomBytes(32);
  chats.seal = () => sealKey;
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  now = START;
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, ${TEST_OWNER.toLowerCase()}, 'now', 'now')`);
  await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${ALICE}, 'Alice', 'alice@example.com', 'now')`);
  await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${ALICE}, 'member', 0, 0)`);
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  theirs = await enrolled(held.db, OTHER_AGENT, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('a message the agent posts by itself', () => {
  test('is kept sealed after the reply, answers no one, marks the chat unread, and a retry with the same id replaces it', async () => {
    const { chat, message } = await start();
    expect((await reply(ours, chat, message)).status).toBe(200);
    await api('GET', `/api/chats/${chat}`);
    now += 60_000;
    expect(await (await post(ours, { chat, id: 'post0000001', after: message, reply: POST })).json()).toEqual({ id: 'post0000001' });
    now += 1_000;
    expect((await post(ours, { chat, id: 'post0000001', after: message, reply: { ...POST, parts: [{ type: 'text', text: 'Moved 43 rows.' }] } })).status).toBe(200);
    const messages = await messagesOf(chat);
    expect(messages.map((m) => [m.role, m.replyTo])).toEqual([['user', null], ['assistant', message], ['assistant', null]]);
    expect(messages[2]).toMatchObject({ id: 'post0000001', reply: { parts: [{ type: 'text', text: 'Moved 43 rows.' }], state: 'done' } });
    expect(messages[0]?.answeredBy).toBe(messages[1]?.id ?? 'none');
    expect(JSON.stringify((await held.client.query('SELECT body FROM chat_messages')).rows)).not.toContain('Moved');
    const list = await api('GET', '/api/chats');
    expect(field<{ activity: unknown }[]>(list.body, 'chats')[0]?.activity).toBeNull();
  });

  test("a reply or a post saved again keeps its time and the chat's place in the list", async () => {
    const first = await start('First chat');
    const second = await start('Second chat');
    expect((await reply(ours, first.chat, first.message)).status).toBe(200);
    expect((await post(ours, { chat: first.chat, id: 'post0000009', after: first.message, reply: POST })).status).toBe(200);
    now += 60_000;
    expect((await reply(ours, second.chat, second.message)).status).toBe(200);
    const before = await messagesOf(first.chat);
    now += 60 * 60_000;
    expect((await reply(ours, first.chat, first.message)).status).toBe(200);
    expect((await post(ours, { chat: first.chat, id: 'post0000009', after: first.message, reply: { ...POST, parts: [{ type: 'text', text: 'Moved 43 rows.' }] } })).status).toBe(200);
    const after = await messagesOf(first.chat);
    expect(after.map((m) => [m.id, (m as unknown as { at: number }).at])).toEqual(before.map((m) => [m.id, (m as unknown as { at: number }).at]));
    expect(after[2]?.reply).toMatchObject({ parts: [{ type: 'text', text: 'Moved 43 rows.' }] });
    const listed = field<{ id: string }[]>((await api('GET', '/api/chats')).body, 'chats').map((chat) => chat.id);
    expect(listed).toEqual([second.chat, first.chat]);
  });

  test('a post makes the chat unread for a person who read up to the reply', async () => {
    const { chat, message } = await start();
    await reply(ours, chat, message);
    await api('GET', `/api/chats/${chat}`);
    await post(ours, { chat, id: 'post0000002', after: message, reply: POST });
    const list = await api('GET', '/api/chats');
    expect(field<{ activity: unknown }[]>(list.body, 'chats')[0]?.activity).toBe('unread');
  });

  test('is refused for another agent, a message that is not a person’s, an old chat, a taken id and a bad body', async () => {
    const { chat, message } = await start();
    expect((await post(theirs, { chat, id: 'post0000003', after: message, reply: POST })).status).toBe(404);
    expect((await post(ours, { chat, id: 'post0000003', after: 'nope0000000', reply: POST })).status).toBe(404);
    expect((await post(ours, { chat, id: 'post0000003', after: message, reply: { parts: [{ type: 'nope' }], state: 'done', error: null } })).status).toBe(400);
    expect((await post(ours, { chat, id: message, after: message, reply: POST })).status).toBe(409);
    now += 8 * 24 * 60 * 60_000;
    expect((await post(ours, { chat, id: 'post0000003', after: message, reply: POST })).status).toBe(409);
    expect((await messagesOf(chat)).map((m) => m.role)).toEqual(['user']);
  });

  test(`keeps at most ${String(POSTS_PER_HOUR)} posts an hour in a chat, and a post never counts as an answer to a waiting message`, async () => {
    const { chat, message } = await start();
    for (let i = 0; i < POSTS_PER_HOUR - 1; i += 1) expect((await post(ours, { chat, id: `p${String(i).padStart(10, '0')}`, after: message, reply: POST })).status).toBe(200);
    const racing = await Promise.all([post(ours, { chat, id: 'prace000001', after: message, reply: POST }), post(ours, { chat, id: 'prace000002', after: message, reply: POST })]);
    expect(racing.map((res) => res.status).sort()).toEqual([200, 429]);
    const over = await post(ours, { chat, id: 'pover000000', after: message, reply: POST });
    expect([over.status, await over.json()]).toEqual([429, { error: `the agent already posted ${String(POSTS_PER_HOUR)} messages in this chat in the last hour`, code: 'post_limit' }]);
    const list = await api('GET', '/api/chats');
    expect(field<{ activity: unknown }[]>(list.body, 'chats')[0]?.activity).toBe('unread');
    expect((await messagesOf(chat))[0]?.answeredBy).toBeNull();
    now += 61 * 60_000;
    expect((await post(ours, { chat, id: 'pover000000', after: message, reply: POST })).status).toBe(200);
  });
});

const rename = (agent: SignedAgent, chat: string, title: unknown): Promise<Response> => agentCall({ base, host } as never, agent, '/api/agents/chats/title', { chat, title }, now);

const shownWithEvents = async (chat: string): Promise<Shown[]> => (await api('GET', `/api/chats/${chat}?events=1`)).body.messages as Shown[];

const titleOf = async (chat: string): Promise<string> => field<string>((await api('GET', `/api/chats/${chat}`)).body.chat, 'title');

describe('renaming a chat', () => {
  test('a person\'s rename leaves a line in the chat, shown only to a page that asks for events, and the same title leaves none', async () => {
    const { chat, message } = await start();
    await reply(ours, chat, message);
    expect((await api('PATCH', `/api/chats/${chat}`, { title: 'Tracker move' })).status).toBe(200);
    expect((await api('PATCH', `/api/chats/${chat}`, { title: 'Tracker move' })).status).toBe(200);
    const shown = await shownWithEvents(chat);
    expect(shown.map((m) => m.role)).toEqual(['user', 'assistant', 'event']);
    expect(shown[2]?.author).toBe(ALICE);
    expect(shown[2]?.event).toEqual({ kind: 'renamed', title: 'Tracker move' });
    expect((await messagesOf(chat)).map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  test('a rename line does not hide an unread reply', async () => {
    const { chat, message } = await start();
    await reply(ours, chat, message);
    await api('PATCH', `/api/chats/${chat}`, { title: 'Tracker move' });
    const list = await api('GET', '/api/chats');
    expect(field<{ activity: unknown }[]>(list.body, 'chats')[0]?.activity).toBe('unread');
  });

  test('the agent renames its own chat, with a line of its own, and nobody else\'s', async () => {
    const { chat } = await start();
    const res = await rename(ours, chat, '  Tracker   move ');
    expect([res.status, await res.json()]).toEqual([200, { renamed: true }]);
    expect(await titleOf(chat)).toBe('Tracker move');
    const again = await rename(ours, chat, 'Tracker move');
    expect(await again.json()).toEqual({ renamed: false });
    const line = (await shownWithEvents(chat)).at(-1);
    expect([line?.role, line?.author, line?.event]).toEqual(['event', null, { kind: 'renamed', title: 'Tracker move' }]);
    expect((await rename(theirs, chat, 'Theirs')).status).toBe(404);
    expect((await rename(ours, chat, '')).status).toBe(400);
    expect((await rename(ours, chat, 'x'.repeat(81))).status).toBe(400);
    expect(await titleOf(chat)).toBe('Tracker move');
  });

  test(`lets the agent rename a chat ${String(RENAMES_PER_HOUR)} times an hour`, async () => {
    const { chat } = await start();
    for (let i = 0; i < RENAMES_PER_HOUR; i += 1) expect((await rename(ours, chat, `Title ${String(i)}`)).status).toBe(200);
    const over = await rename(ours, chat, 'One more');
    expect([over.status, await over.json()]).toEqual([429, { error: `the agent already renamed this chat ${String(RENAMES_PER_HOUR)} times in the last hour`, code: 'rename_limit' }]);
    now += 61 * 60_000;
    expect((await rename(ours, chat, 'One more')).status).toBe(200);
  });
});

const workers = (agent: SignedAgent, chat: string, running: unknown): Promise<Response> => agentCall({ base, host } as never, agent, '/api/agents/chats/workers', { chat, running }, now);

const activityIn = async (chat: string): Promise<unknown> => field<{ id: string; activity: unknown }[]>((await api('GET', '/api/chats')).body, 'chats').find((listed) => listed.id === chat)?.activity;

describe('workers that run in a chat', () => {
  test('keep the chat working after its reply until the agent says they stopped, without moving the chat up the list', async () => {
    const first = await start('First chat');
    await reply(ours, first.chat, first.message);
    now += 1_000;
    const second = await start('Second chat');
    await reply(ours, second.chat, second.message);
    await api('GET', `/api/chats/${first.chat}`);
    expect(await activityIn(first.chat)).toBeNull();
    now += 60_000;
    const res = await workers(ours, first.chat, true);
    expect([res.status, await res.json()]).toEqual([200, { running: true }]);
    expect(await activityIn(first.chat)).toBe('working');
    expect(field<string>((await api('GET', `/api/chats/${first.chat}`)).body.chat, 'activity')).toBe('working');
    expect(field<{ id: string }[]>((await api('GET', '/api/chats')).body, 'chats').map((listed) => listed.id)).toEqual([second.chat, first.chat]);
    expect((await workers(ours, first.chat, false)).status).toBe(200);
    expect(await activityIn(first.chat)).toBeNull();
  });

  test('never hide a new reply: the chat is unread until it is opened, then working', async () => {
    const { chat, message } = await start();
    await workers(ours, chat, true);
    expect(await activityIn(chat)).toBe('working');
    await reply(ours, chat, message);
    expect(await activityIn(chat)).toBe('unread');
    expect(field<string>((await api('GET', `/api/chats/${chat}`)).body.chat, 'activity')).toBe('working');
    expect(await activityIn(chat)).toBe('working');
  });

  test('stop counting 15 minutes after the last time the agent said they run', async () => {
    const { chat, message } = await start();
    await reply(ours, chat, message);
    await api('GET', `/api/chats/${chat}`);
    await workers(ours, chat, true);
    now += WORKERS_HOLD_MS - 1;
    expect(await activityIn(chat)).toBe('working');
    await workers(ours, chat, true);
    now += WORKERS_HOLD_MS;
    expect(await activityIn(chat)).toBeNull();
  });

  test("are refused for another agent's chat and a bad body", async () => {
    const { chat } = await start();
    expect((await workers(theirs, chat, true)).status).toBe(404);
    expect((await workers(ours, chat, 'yes')).status).toBe(400);
    expect((await workers(ours, 'nope', true)).status).toBe(400);
    expect((await held.client.query('SELECT workers_until FROM chats')).rows).toEqual([{ workers_until: null }]);
  });
});
