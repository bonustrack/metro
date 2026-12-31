import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { chatLink, CLOSED_CHAT } from '@metro-labs/core/chat-links';
import { SESSION_HOPS_MAX, SESSION_SENDS_PER_HOUR } from '@metro-labs/core/chat-sessions';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { signChatTicket } from '@metro-labs/http/chat-ticket';
import { chatMembers } from '../src/db/schema.ts';
import { accountId } from '../src/db/account-ids.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const AGENT = 'agent000001';
const OTHER_AGENT = 'agent000002';

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = Date.parse('2026-12-28T09:00:00.000Z');
let ours: SignedAgent;
let theirs: SignedAgent;
const seal = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

interface Row {
  id: string;
  role: string;
  text: string | null;
  via?: string;
  event?: { kind: string; to: string };
}

async function api(method: string, path: string, body?: unknown, who = ALICE): Promise<Answer> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: TEST_OWNER, role: 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function act(name: 'list' | 'read' | 'send', body: Record<string, unknown>, agent = ours): Promise<Answer> {
  now += 1000;
  const res = await agentCall({ base, host }, agent, `/api/agents/chats/sessions/${name}`, { by: ALICE, ...body }, now);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function start(text: string, { project = 'Metro', who = ALICE, members = [], agent = AGENT }: { project?: string | null; who?: string; members?: string[]; agent?: string } = {}): Promise<string> {
  now += 1000;
  const res = await api('POST', '/api/chats', { agent, text, members, ...(project === null ? {} : { project }) }, who);
  expect(res.status).toBe(200);
  return (res.body.chat as { id: string }).id;
}

const rows = async (chat: string, who = ALICE): Promise<Row[]> => (await api('GET', `/api/chats/${chat}?events=1`, undefined, who)).body.messages as Row[];
const link = (chat: string, title: string): string => chatLink(`#/${TEST_OWNER}/chat/${chat}`, title);
const ids = (answer: Answer): string[] => (answer.body.chats as { id: string }[]).map((chat) => chat.id);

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
  for (const [user, name] of [[ALICE, 'Alice'], [BOB, 'Bob']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${name}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  theirs = await enrolled(held.db, OTHER_AGENT, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('a chat that reaches another chat', () => {
  test('finds only chats of its agent and its project that the person can open', async () => {
    const from = await start('Build');
    const near = await start('Landing page');
    const elsewhere = await start('Other project', { project: 'Wesh' });
    const loose = await start('No project', { project: null });
    const foreign = await start('Other agent', { agent: OTHER_AGENT });
    const closed = await start('Only Bob', { who: BOB });
    const listed = await act('list', { chat: from });
    expect(listed.body).toMatchObject({ project: 'Metro', chats: [{ id: near, title: 'Landing page', link: link(near, 'Landing page'), write: true }] });
    expect(ids(listed)).toEqual([near]);
    for (const target of [elsewhere, loose, foreign, closed, from, 'nope', 'chat0000000']) {
      expect((await act('read', { chat: from, target })).status).toBe(404);
      expect((await act('send', { chat: from, target, text: 'hi' })).status).toBe(404);
    }
    for (const chat of [elsewhere, closed]) expect(await rows(chat, chat === closed ? BOB : ALICE)).toHaveLength(1);
  });

  test('reaches nothing from a chat with no project, for someone who never wrote there, or for another agent', async () => {
    const from = await start('Build', { members: [BOB] });
    const near = await start('Landing page');
    expect((await act('list', { chat: await start('Loose', { project: null }) })).status).toBe(409);
    for (const by of [BOB, 'user_01NOBODY', '', 7]) expect((await act('send', { chat: from, target: near, text: 'hi', by })).status).toBe(403);
    expect((await act('list', { chat: from }, theirs)).status).toBeGreaterThanOrEqual(400);
    expect(await rows(near)).toHaveLength(1);
  });

  test('reaches nothing for a person who left the organization', async () => {
    const from = await start('Build');
    const near = await start('Landing page');
    await held.db.execute(sql`DELETE FROM memberships WHERE user_id = ${ALICE}`);
    expect((await act('send', { chat: from, target: near, text: 'hi' })).status).toBe(403);
  });

  test('leaves its message there, a line here, and answers who the work is for', async () => {
    const from = await start('Build');
    const near = await start('Landing page');
    const sent = await act('send', { chat: from, target: near, text: ' Are the colours final? ' });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ target: near, title: 'Landing page', from: { chat: from, title: 'Build' }, sender: { name: 'Alice' }, model: null });
    expect((await rows(near)).at(-1)).toMatchObject({ id: sent.body.message, role: 'user', text: 'Are the colours final?', via: link(from, 'Build') });
    expect((await rows(from)).at(-1)).toMatchObject({ role: 'event', event: { kind: 'wrote', to: link(near, 'Landing page') } });
    expect((await api('POST', `/api/chats/${near}/messages/${String(sent.body.message)}/ticket`)).status).toBe(409);
    const read = await act('read', { chat: near, target: from });
    expect(read.body).toMatchObject({ title: 'Build', older: 0, messages: [{ who: 'Alice', text: 'Build' }] });
  });

  test('never tells the title of the other chat to a member who cannot open it', async () => {
    const from = await start('Secret plan');
    const near = await start('Landing page', { members: [BOB] });
    await act('send', { chat: from, target: near, text: 'hi' });
    expect((await rows(near, BOB)).at(-1)?.via).toBe(CLOSED_CHAT);
    expect(JSON.stringify((await api('GET', '/api/chats?preview=1', undefined, BOB)).body)).not.toContain('Secret');
  });

  test('reads but never writes where the person only reads', async () => {
    const near = await start('Landing page', { who: BOB });
    expect((await api('PATCH', `/api/chats/${near}`, { shared: 'organization', orgAccess: 'read' }, BOB)).status).toBe(200);
    const from = await start('Build');
    expect((await act('list', { chat: from })).body).toMatchObject({ chats: [{ id: near, write: false }] });
    expect((await act('read', { chat: from, target: near })).status).toBe(200);
    expect((await act('send', { chat: from, target: near, text: 'hi' })).status).toBe(403);
  });

  test('stops a chain with no person in it, and starts again once a person writes', async () => {
    const one = await start('One');
    const two = await start('Two');
    const pairOf = (n: number): [string, string] => (n % 2 === 0 ? [one, two] : [two, one]);
    for (let n = 0; n < SESSION_HOPS_MAX; n += 1) {
      const [chat, target] = pairOf(n);
      expect((await act('send', { chat, target, text: `hop ${String(n)}` })).status).toBe(200);
    }
    const [chat, target] = pairOf(SESSION_HOPS_MAX);
    expect((await act('send', { chat, target, text: 'too far' })).status).toBe(409);
    now += 1000;
    expect((await api('POST', `/api/chats/${chat}/messages`, { text: 'go on' })).status).toBe(200);
    expect((await act('send', { chat, target, text: 'again' })).status).toBe(200);
  });

  test('sends so many an hour and no more', async () => {
    const from = await start('Build');
    const near = await start('Landing page');
    const far = await start('Prices');
    for (let n = 0; n < SESSION_SENDS_PER_HOUR; n += 1) expect((await act('send', { chat: from, target: n % 2 === 0 ? near : far, text: 'hi' })).status).toBe(200);
    expect((await act('send', { chat: from, target: near, text: 'hi' })).status).toBe(409);
    now += 60 * 60_000;
    expect((await act('send', { chat: from, target: near, text: 'hi' })).status).toBe(200);
  });
});

async function browser(body: Record<string, unknown>, agent = ours): Promise<boolean> {
  const res = await agentCall({ base, host }, agent, '/api/agents/chats/browser', body, ++now);
  const value: unknown = await res.json();
  return res.status === 200 && typeof value === 'object' && value !== null && 'allowed' in value && value.allowed === true;
}

describe('a live browser on the signing agent', () => {
  test('only a current writer can act and a viewer needs a signed reading ticket for this chat', async () => {
    const chat = await start('Browser', { members: [BOB] });
    const other = await start('Other');
    const { ticket } = (await api('POST', `/api/chats/${chat}/ticket`, undefined, BOB)).body;
    expect(await browser({ chat, by: BOB })).toBe(true);
    expect(await browser({ chat, ticket })).toBe(true);
    expect(await browser({ chat, ticket }, theirs)).toBe(false);
    expect(await browser({ chat: other, ticket })).toBe(false);
    expect(await browser({ chat, ticket: 'invalid' })).toBe(false);
    expect(await browser({ chat })).toBe(false);
    const sent = await api('POST', `/api/chats/${chat}/messages`, { text: 'go' });
    expect(await browser({ chat, ticket: sent.body.ticket })).toBe(false);
    expect((await api('PATCH', `/api/chats/${chat}`, { members: [BOB], readers: [BOB] })).status).toBe(200);
    expect(await browser({ chat, by: BOB })).toBe(false);
    const { watch } = (await api('POST', `/api/chats/${chat}/ticket`, undefined, BOB)).body;
    expect(await browser({ chat, ticket: watch })).toBe(true);
    expect((await api('PATCH', `/api/chats/${chat}`, { members: [] })).status).toBe(200);
    expect(await browser({ chat, ticket: watch })).toBe(false);
    expect(await browser({ chat, ticket })).toBe(false);
  });

  test('a guest must keep a seat to see the stream', async () => {
    const chat = await start('Browser');
    const user = 'user_01GUEST';
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, 'Guest', 'guest@example.com', 'now')`);
    await held.db.insert(chatMembers).values({ chat, userId: user, addedBy: ALICE, addedAt: now, access: 'read', guest: true });
    const ticket = signChatTicket(signer, { organization: TEST_OWNER, agent: AGENT, chat, user, name: 'Guest', email: null, admin: false, guest: true, act: 'watch', message: null, digest: null, files: [], group: true }, now);
    expect(await browser({ chat, ticket })).toBe(true);
    expect(await browser({ chat, by: user })).toBe(false);
    await held.db.execute(sql`DELETE FROM chat_members WHERE chat = ${chat}`);
    expect(await browser({ chat, ticket })).toBe(false);
  });

  test('a still-signed ticket cannot outlive membership, the chat or its own expiry', async () => {
    const chat = await start('Browser', { members: [BOB] });
    const { ticket } = (await api('POST', `/api/chats/${chat}/ticket`, undefined, BOB)).body;
    const alice = (await api('POST', `/api/chats/${chat}/ticket`)).body.ticket;
    expect(await browser({ chat, ticket })).toBe(true);
    await held.db.execute(sql`DELETE FROM memberships WHERE user_id = ${BOB}`);
    expect(await browser({ chat, ticket })).toBe(false);
    expect(await browser({ chat, by: BOB })).toBe(false);
    now += 121_000;
    expect(await browser({ chat, ticket: alice })).toBe(false);
    expect(await browser({ chat, by: ALICE })).toBe(true);
    expect((await api('DELETE', `/api/chats/${chat}`)).status).toBe(200);
    expect(await browser({ chat, by: ALICE })).toBe(false);
  });
});
