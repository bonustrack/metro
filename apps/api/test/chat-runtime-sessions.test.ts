import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { newId } from '@metro-labs/core/ids';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { bearer, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const AGENT = 'agent000001';
const CLAUDE = 'b1f0c2d4-1111-4222-8333-444455556666';
const CLAUDE_OLD = 'a1f0c2d4-1111-4222-8333-444455556666';
const CODEX = 'codex:019b2c3e-1111-7222-8333-944455556666';
const CODEX_NEXT = 'codex:019b2c3e-1111-7222-8333-944455556667';
const START = Date.parse('2026-12-22T09:00:00.000Z');

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = START;
let ours: SignedAgent;
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

const call = async (path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
  const res = await agentCall({ base, host } as never, ours, path, body, now);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

async function asPerson(method: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}${path}`, { method, headers: { authorization: await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'admin' }), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return (await res.json()) as Record<string, unknown>;
}

async function startChat(text = 'Hello'): Promise<{ chat: string; first: string }> {
  const answer = (await asPerson('POST', '/api/chats', { agent: AGENT, text })) as { chat: { id: string } };
  const page = await fetch(`${base}/api/chats/${answer.chat.id}`, { headers: { authorization: await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'admin' }) } });
  return { chat: answer.chat.id, first: ((await page.json()) as { messages: { id: string }[] }).messages[0]?.id ?? '' };
}

async function ask(chat: string, text: string): Promise<string> {
  now += 1_000;
  return ((await asPerson('POST', `/api/chats/${chat}/messages`, { text })) as { message: { id: string } }).message.id;
}

async function answer(chat: string, message: string, text: string): Promise<void> {
  now += 1_000;
  const reply = { parts: [{ type: 'text', text }, { type: 'tool', id: 't1', name: 'Read', input: '{"file":"plan.md"}', result: 'the plan', ok: true }], state: 'done', error: null };
  expect((await call('/api/agents/chats/reply', { chat, message, reply })).status).toBe(200);
}

const read = async (chat: string): Promise<Record<string, unknown>> => (await call('/api/agents/chats/session/read', { chat })).body;

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const sealKey = randomBytes(32);
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => sealKey, signer: () => signer, now: () => now };
  const agentChats: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agentChats) || handleChatsApiRequest(req, res, chats)));
  agentChats.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  now = START;
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, ${TEST_OWNER.toLowerCase()}, 'now', 'now')`);
  await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${ALICE}, 'Alice', 'alice@example.com', 'now')`);
  await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${ALICE}, 'admin', 0, 0)`);
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe("a chat's session on each runtime", () => {
  test('a switch keeps the session the chat left, from the first message it did not see, and a save with no switch keeps the others', async () => {
    const { chat, first } = await startChat();
    expect(await read(chat)).toEqual({ session: null, sessions: {} });
    await call('/api/agents/chats/session', { chat, session: CLAUDE });
    expect(await read(chat)).toEqual({ session: CLAUDE, sessions: { claude: { session: CLAUDE, from: null } } });
    const second = await ask(chat, 'Now on Codex');
    expect((await call('/api/agents/chats/session', { chat, session: CODEX, left: { session: CLAUDE, before: second } })).body).toEqual({ session: CODEX });
    expect(await read(chat)).toEqual({ session: CODEX, sessions: { codex: { session: CODEX, from: null }, claude: { session: CLAUDE, from: second } } });
    await call('/api/agents/chats/session', { chat, session: CODEX_NEXT });
    expect(await read(chat)).toEqual({ session: CODEX_NEXT, sessions: { codex: { session: CODEX_NEXT, from: null }, claude: { session: CLAUDE, from: second } } });
    const third = await ask(chat, 'Back on Claude');
    await call('/api/agents/chats/session', { chat, session: CLAUDE, left: { session: CODEX_NEXT, before: third } });
    expect(await read(chat)).toEqual({ session: CLAUDE, sessions: { claude: { session: CLAUDE, from: null }, codex: { session: CODEX_NEXT, from: third } } });
    expect((await call('/api/agents/chats/session', { chat, session: CODEX, left: { session: '../x', before: first } })).status).toBe(400);
    expect((await call('/api/agents/chats/session', { chat, session: CODEX, left: { session: CLAUDE, before: 'msgNotHere1' } })).status).toBe(404);
    await call('/api/agents/chats/session', { chat, session: null });
    expect(await read(chat)).toEqual({ session: null, sessions: {} });
  });

  test('an older box that switches without naming the session it left clears the others, so a stale one is never resumed', async () => {
    const { chat } = await startChat();
    const second = await ask(chat, 'On Codex');
    await call('/api/agents/chats/session', { chat, session: CODEX, left: { session: CLAUDE, before: second } });
    await call('/api/agents/chats/session', { chat, session: CLAUDE_OLD });
    expect(await read(chat)).toEqual({ session: CLAUDE_OLD, sessions: { claude: { session: CLAUDE_OLD, from: null } } });
  });

  test('a chat that switched before Metro kept every runtime resumes its last Claude Code session from the first message after it', async () => {
    const { chat } = await startChat();
    for (const [session, lastAt] of [[CLAUDE_OLD, START + 100], [CLAUDE, START + 500]] as const) {
      await held.db.execute(sql`INSERT INTO agent_sessions (id, owner, agent, session, kind, chat, path, last_at, created_at, updated_at) VALUES (${newId()}, ${TEST_OWNER}, ${AGENT}, ${session}, 'chat', ${chat}, ${`${session}.jsonl`}, ${lastAt}, 0, 0)`);
    }
    const missed = await ask(chat, 'Asked on Codex');
    await held.db.execute(sql`UPDATE chats SET session = ${CODEX} WHERE id = ${chat}`);
    expect(await read(chat)).toEqual({ session: CODEX, sessions: { codex: { session: CODEX, from: null }, claude: { session: CLAUDE, from: missed } } });
    await held.db.execute(sql`UPDATE agent_sessions SET deleted_at = 1 WHERE session = ${CLAUDE}`);
    expect(await read(chat)).toEqual({ session: CODEX, sessions: { codex: { session: CODEX, from: null }, claude: { session: CLAUDE_OLD, from: missed } } });
  });
});

describe("a chat's earlier messages", () => {
  test('a resumed session gets what it missed from the first message it did not see, and the whole chat comes beside it with tool calls', async () => {
    const { chat, first } = await startChat();
    await answer(chat, first, 'Hi there');
    const second = await ask(chat, 'Asked on Codex');
    await answer(chat, second, 'Codex answer');
    const third = await ask(chat, 'Back on Claude');
    const agent = (text: string) => ({ role: 'agent', name: null, text, tools: ['Read'], calls: [{ name: 'Read', input: '{"file":"plan.md"}', result: 'the plan' }] });
    const person = (text: string) => ({ role: 'person', name: 'Alice', text, tools: [], calls: [] });
    expect((await call('/api/agents/chats/history', { chat, before: third, from: second })).body).toEqual({
      history: [person('Hello'), agent('Hi there'), person('Asked on Codex'), agent('Codex answer')],
      older: 0,
      missed: [person('Asked on Codex'), agent('Codex answer')],
      missedOlder: 0,
    });
    expect((await call('/api/agents/chats/history', { chat, before: third, from: 'msgNotHere1' })).body).toMatchObject({ missed: null });
    expect((await call('/api/agents/chats/history', { chat, before: third, from: third })).body).toMatchObject({ missed: [], missedOlder: 0 });
    expect((await call('/api/agents/chats/history', { chat, before: third })).body.missed).toBeUndefined();
  });

  test('a long chat keeps its newest messages within 200,000 characters and says how many older ones are left out', async () => {
    const { chat, first } = await startChat();
    await answer(chat, first, 'ok');
    for (let n = 0; n < 18; n += 1) {
      const id = await ask(chat, `${String(n)} ${'x'.repeat(11_990)}`);
      await answer(chat, id, 'ok');
    }
    const body = (await call('/api/agents/chats/history', { chat })).body as { history: { text: string }[]; older: number };
    expect(body.history.reduce((sum, entry) => sum + entry.text.length, 0)).toBeLessThanOrEqual(200_000);
    expect(body.older).toBeGreaterThan(0);
    expect(body.history.length + body.older).toBe(38);
    expect(body.history.at(-2)?.text.startsWith('17 ')).toBe(true);
  });
});
