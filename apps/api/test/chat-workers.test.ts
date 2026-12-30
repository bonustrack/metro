import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { workerStarted } from '@metro-labs/core/chat-workers';
import { accountId } from '../src/db/account-ids.ts';
import { handleSessionPagesRequest } from '../src/sessions/page-api.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const WORKER = 'worker00001';
const TASK = 'read the numbers of CANARY-7c1e';
const TOOL = { type: 'tool', id: 't1', name: 'mcp__metro__bash', input: '{}', result: 'ok', ok: true };
const START = 1_798_440_000_000;

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = START;
let ours: SignedAgent;
let theirs: SignedAgent;
let chat = '';
const seal = randomBytes(32);
const signer = { kid: 'chat-key', privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey };

async function api(method: string, path: string, body?: unknown, who = ALICE) {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: TEST_OWNER, role: 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function save(change: Record<string, unknown> = {}, agent = ours) {
  now += 1000;
  const reply = { parts: [{ type: 'text', text: 'I look' }, TOOL], state: 'error', error: null };
  const res = await agentCall({ base, host } as never, agent, '/api/agents/chats/worker', { chat, worker: WORKER, title: 'Count', task: TASK, choice: 'gemini:gemini-4-neon', startedAt: START, running: true, reply, ...change }, now);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const finished = { running: false, reply: { parts: [TOOL, { type: 'text', text: 'There are 12.' }], state: 'done', error: null, tokens: 40 } };
const shown = async (): Promise<unknown> => ((await api('GET', `/api/chats/${chat}`)).body.messages as { reply: { parts: unknown[] } | null }[]).flatMap((one) => one.reply?.parts ?? [])[0];

async function replied(worker = WORKER): Promise<void> {
  const message = ((await api('GET', `/api/chats/${chat}`)).body.messages as { id: string }[])[0]?.id;
  const part = { type: 'tool', id: 'toolu_1', name: 'mcp__metro__worker_start', input: '{"description":"Count"}', result: workerStarted(worker, 'gemini:gemini-4-neon'), ok: true };
  now += 1000;
  expect((await agentCall({ base, host } as never, ours, '/api/agents/chats/reply', { chat, message, answers: [message], reply: { parts: [part], state: 'done', error: null } }, now)).status).toBe(200);
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleSessionPagesRequest(req, res, chats) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'owner', 'now', 'now')`);
  for (const user of [ALICE, BOB]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${user}, ${`${user}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
  }
  ours = await enrolled(held.db, 'agent000001', TEST_OWNER);
  theirs = await enrolled(held.db, 'agent000002', TEST_OWNER);
  await openAgents(held.db);
  chat = ((await api('POST', '/api/chats', { agent: 'agent000001', text: 'Hello', members: [] })).body.chat as { id: string }).id;
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.client.close();
});

describe('the workers of a chat', () => {
  test('are kept while they work and when they end, sealed, with their report and their steps', async () => {
    expect((await save()).body).toEqual({ kept: true });
    await replied();
    expect(await shown()).toMatchObject({ id: WORKER, worker: WORKER, result: null, ok: null, steps: 1 });
    await save(finished);
    expect(await shown()).toMatchObject({ id: WORKER, worker: WORKER, result: 'There are 12.', ok: true, steps: 1, tokens: 40 });
    expect((await api('GET', `/api/chats/${chat}/workers/${WORKER}`)).body.parts).toMatchObject([{ name: 'mcp__metro__bash' }, { text: 'There are 12.' }]);
    const raw = JSON.stringify((await held.client.query('SELECT * FROM chat_workers')).rows);
    for (const secret of ['CANARY', 'Count', 'There are']) expect(raw).not.toContain(secret);
  });

  test('a late save of a running worker never opens an ended one again', async () => {
    await save(finished);
    expect((await save()).body).toEqual({ kept: false });
    await replied();
    expect(await shown()).toMatchObject({ result: 'There are 12.', ok: true });
  });

  test('a running worker says since when, so a page without the live view never shows it as stopped, but not after a day', async () => {
    const startedAt = Date.now() - 60_000;
    await save({ startedAt });
    await replied();
    expect(await shown()).toMatchObject({ result: null, since: startedAt });
    await save({ ...finished, startedAt });
    expect(await shown()).not.toHaveProperty('since');
    await save({ worker: 'worker00002', startedAt: Date.now() - 25 * 60 * 60_000 });
    await replied('worker00002');
    expect(await shown()).not.toHaveProperty('since');
  });

  test('another agent cannot write them, and a person who cannot open the chat cannot read them', async () => {
    expect((await save({}, theirs)).status).toBe(404);
    await save();
    expect((await api('GET', `/api/chats/${chat}/workers/${WORKER}`, undefined, BOB)).status).toBe(404);
  });

  test('a worker with a missing or wrong field is refused', async () => {
    for (const bad of [{ worker: '../x' }, { title: '' }, { choice: 3 }, { reply: null }, { startedAt: -1 }, { running: 'yes' }]) expect((await save(bad)).status).toBe(400);
  });
});
