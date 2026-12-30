import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { textDigest } from '@metro-labs/http/chat-ticket';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { pruneRuns } from '../src/db/routines.ts';
import { moveAgentRows } from '../src/db/servers.ts';
import { handleRoutinesRequest } from '../src/routines/api.ts';
import { addMemoryRoutines, MEMORY_PROMPT, memoryRule } from '../src/routines/memory.ts';
import { runDue, type RoutinesDeps } from '../src/routines/runs.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { addAgent, addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const DAVE = 'user_01DAVE';
const AGENT = 'agent000001';
const REMOTE = 'agent000009';
const OTHER = 'agent000002';
const DAILY = { every: 'day', hour: 9, minute: 30, zone: 'Europe/Zurich' };
const START = Date.parse('2026-12-17T07:00:00.000Z');

interface BoxCall {
  authorization: string;
  ticket: Record<string, unknown>;
  text: string;
}

let held: TestDb;
let server: Server;
let box: Server;
let base = '';
let host = '';
let boxHost = '';
let now = START;
let ours: SignedAgent;
let deps: RoutinesDeps;
let boxStatus = 200;
const calls: BoxCall[] = [];
const seal = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

async function api(method: string, path: string, body?: unknown, who = ALICE, org = TEST_OWNER, role = 'member'): Promise<Answer> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: org, role }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const payload = (token: string): Record<string, unknown> => JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;

async function add(input: Record<string, unknown> = {}, who = ALICE): Promise<string> {
  const res = await api('POST', '/api/routines', { agent: AGENT, title: 'Morning report', prompt: 'Write the morning report.', rule: DAILY, ...input }, who);
  expect(res.status).toBe(200);
  return (res.body.routine as { id: string }).id;
}

interface Page {
  routine: { id: string; title: string; prompt: string | null; enabled: boolean; paused: string | null; nextAt: number | null; lastAt: number | null; manage: boolean; last: { chat: string; state: string } | null; by: { id: string; name: string | null } };
  runs: { chat: string; at: number; state: string; error: string | null }[];
}

const page = async (id: string, who = ALICE): Promise<Page> => (await api('GET', `/api/routines/${id}`, undefined, who)).body as unknown as Page;

const listed = async (who = ALICE, org = TEST_OWNER): Promise<{ id: string; manage: boolean; title: string }[]> => (await api('GET', '/api/routines', undefined, who, org)).body.routines as { id: string; manage: boolean; title: string }[];

const chatIds = async (who = ALICE): Promise<string[]> => ((await api('GET', '/api/chats', undefined, who)).body.chats as { id: string }[]).map((chat) => chat.id);

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  deps = { ...chats, mint: (claims) => `head.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`, fetch: () => Promise.reject(new Error('the public fetch must not be used for a local server')), localFetch: (url, init) => fetch(url, init) };
  server = createServer((req, res) => {
    if (!handleAgentChatsRequest(req, res, agents) && !handleRoutinesRequest(req, res, deps) && !handleChatsApiRequest(req, res, chats)) res.writeHead(404).end();
  });
  box = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { ticket: string; text: string };
      if (req.url === '/api/chat/turns' && req.method === 'POST') calls.push({ authorization: req.headers.authorization ?? '', ticket: payload(body.ticket), text: body.text });
      res.writeHead(boxStatus, { 'content-type': 'application/json' }).end(JSON.stringify({ turn: 'turn1', queued: false }));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(randomInt(10_000, 20_000), '127.0.0.1', resolve);
  });
  await new Promise<void>((resolve) => {
    box.listen(randomInt(20_000, 30_000), '127.0.0.1', resolve);
  });
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  base = `http://${host}`;
  boxHost = `localhost:${String((box.address() as AddressInfo).port)}`;
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

afterAll(async () => {
  server.close();
  box.close();
  await held.close();
});

beforeEach(async () => {
  now = START;
  boxStatus = 200;
  calls.length = 0;
  deps.localFetch = (url, init) => fetch(url, init);
  await held.reset();
  await held.client.exec('TRUNCATE chat_tags, chats, routines CASCADE');
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
  for (const [user, name, org, role] of [[ALICE, 'Alice', TEST_OWNER, 'member'], [BOB, 'Bob', TEST_OWNER, 'member'], [CAROL, 'Carol', TEST_OWNER, 'admin'], [DAVE, 'Dave', TEST_STRANGER, 'member']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${String(name).toLowerCase()}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${org}, ${user}, ${role}, 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  await held.db.execute(sql`UPDATE agents SET host = ${boxHost} WHERE id = ${AGENT}`);
  await addRemoteAgent(held.db, REMOTE, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

describe('a routine', () => {
  test('anyone in the organization adds one and reads it; only its maker or an admin changes it', async () => {
    const id = await add();
    const made = await page(id);
    expect(made.routine).toMatchObject({ title: 'Morning report', prompt: 'Write the morning report.', enabled: true, paused: null, manage: true, last: null, by: { id: ALICE, name: 'Alice' }, nextAt: Date.parse('2026-12-17T08:30:00.000Z') });
    expect(made.runs).toEqual([]);
    expect(await listed(BOB)).toEqual([expect.objectContaining({ id, manage: false, title: 'Morning report' })]);
    expect((await page(id, BOB)).routine.prompt).toBe('Write the morning report.');
    expect(await listed(DAVE, TEST_STRANGER)).toEqual([]);
    expect((await api('GET', `/api/routines/${id}`, undefined, DAVE, TEST_STRANGER)).status).toBe(404);
    expect((await api('PATCH', `/api/routines/${id}`, { title: 'Mine now' }, BOB)).status).toBe(403);
    expect((await api('POST', `/api/routines/${id}/run`, undefined, BOB)).status).toBe(403);
    expect((await api('DELETE', `/api/routines/${id}`, undefined, BOB)).status).toBe(403);
    expect((await api('PATCH', `/api/routines/${id}`, { title: '  Evening   report ' }, CAROL, TEST_OWNER, 'admin')).body).toMatchObject({ routine: { title: 'Evening report', manage: true, by: { id: ALICE } } });
    expect((await api('PATCH', `/api/routines/${id}`, { title: 'x' }, DAVE, TEST_STRANGER)).status).toBe(404);
    expect((await fetch(`${base}/api/routines`)).status).toBe(401);
  });

  test('nothing is kept in the clear, and a bad field is refused', async () => {
    const id = await add({ prompt: 'A secret plan' });
    const rows = await held.client.query<{ title: string; prompt: string; rule: string }>('SELECT title, prompt, rule FROM routines');
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.title).toStartWith('v1.');
    expect(JSON.stringify(rows.rows)).not.toContain('secret');
    expect(JSON.parse(rows.rows[0]?.rule ?? '')).toEqual(DAILY);
    const bad: Record<string, unknown>[] = [
      { title: '' },
      { title: 'x'.repeat(81) },
      { prompt: '  ' },
      { prompt: 'x'.repeat(20_001) },
      { rule: { every: 'minute', minute: 0, zone: 'UTC' } },
      { rule: { every: 'day', hour: 24, minute: 0, zone: 'UTC' } },
      { rule: { every: 'day', hour: 9, minute: 0, zone: 'Mars/Olympus' } },
      { rule: { every: 'week', days: [], hour: 9, minute: 0, zone: 'UTC' } },
      { rule: { every: 'month', day: 31, hour: 9, minute: 0, zone: 'UTC' } },
      { rule: 'daily' },
    ];
    for (const input of bad) expect((await api('POST', '/api/routines', { agent: AGENT, title: 'T', prompt: 'P', rule: DAILY, ...input })).status).toBe(400);
    expect((await api('POST', '/api/routines', { agent: 'agent000404', title: 'T', prompt: 'P', rule: DAILY })).status).toBe(404);
    expect((await api('POST', '/api/routines', { agent: REMOTE, title: 'T', prompt: 'P', rule: DAILY })).status).toBe(409);
    expect((await api('PATCH', `/api/routines/${id}`, { rule: { every: 'never' } })).status).toBe(400);
    expect((await api('PATCH', `/api/routines/${id}`, { enabled: 'yes' })).status).toBe(400);
    expect(await listed()).toHaveLength(1);
  });

  test('pausing clears the next run, resuming and a new rule set it again', async () => {
    const id = await add();
    expect((await api('PATCH', `/api/routines/${id}`, { enabled: false })).body).toMatchObject({ routine: { enabled: false, nextAt: null, paused: null } });
    now += 3 * 3_600_000;
    expect((await api('PATCH', `/api/routines/${id}`, { enabled: true })).body).toMatchObject({ routine: { enabled: true, nextAt: Date.parse('2026-12-18T08:30:00.000Z') } });
    expect((await api('PATCH', `/api/routines/${id}`, { rule: { every: 'hour', minute: 15, zone: 'UTC' } })).body).toMatchObject({ routine: { nextAt: Date.parse('2026-12-17T10:15:00.000Z') } });
    expect((await api('PATCH', `/api/routines/${id}`, { prompt: 'Something else' })).body).toMatchObject({ routine: { prompt: 'Something else', nextAt: Date.parse('2026-12-17T10:15:00.000Z') } });
  });

  test('a change tells the live stream of its organization; a read or a refused change does not', async () => {
    const told: string[] = [];
    deps.live = { chat: () => undefined, person: () => undefined, everyone: () => undefined, routines: (owner) => { told.push(owner); } };
    try {
      const id = await add();
      await page(id);
      await listed();
      expect((await api('PATCH', `/api/routines/${id}`, { title: 'Mine now' }, BOB)).status).toBe(403);
      expect((await api('PATCH', `/api/routines/${id}`, { title: 'Evening report' })).status).toBe(200);
      expect((await api('DELETE', `/api/routines/${id}`)).status).toBe(200);
      expect(told).toEqual([TEST_OWNER, TEST_OWNER, TEST_OWNER]);
    } finally {
      delete deps.live;
    }
  });
});

describe('a run', () => {
  test('Run now starts a chat on the agent server as the maker, and the chat shows only in the history', async () => {
    const id = await add();
    const ran = (await api('POST', `/api/routines/${id}/run`)).body as unknown as Page;
    expect(ran.runs).toEqual([{ chat: expect.any(String), at: START, state: 'running', error: null }]);
    expect(ran.routine).toMatchObject({ lastAt: START, last: { state: 'running' } });
    const chat = ran.runs[0]?.chat ?? '';
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.text).toBe('Write the morning report.');
    expect(payload(call?.authorization.replace('Bearer ', '') ?? '')).toEqual({ sub: ALICE, sid: `routine_${id}`, org_id: TEST_OWNER, role: 'member', use: 'run', agents: [AGENT] });
    expect(call?.ticket).toMatchObject({ org: TEST_OWNER, agent: AGENT, chat, sub: ALICE, act: 'send', sha: textDigest('Write the morning report.'), group: true });
    expect(call?.ticket.admin).toBeUndefined();
    expect(await chatIds()).toEqual([]);
    expect(await chatIds(BOB)).toEqual([]);
    const opened = (await api('GET', `/api/chats/${chat}`, undefined, BOB)).body;
    expect(opened.chat).toMatchObject({ id: chat, title: 'Morning report', access: 'read', shared: 'organization' });
    expect((opened.messages as { role: string; text: string | null }[]).map((m) => [m.role, m.text])).toEqual([['user', 'Write the morning report.']]);
    expect((await api('GET', `/api/chats/${chat}`, undefined, DAVE, TEST_STRANGER)).status).toBe(404);
    expect((await api('POST', `/api/routines/${id}/run`)).status).toBe(409);
    now += 61_000;
    expect((await api('POST', `/api/routines/${id}/run`, undefined, CAROL, TEST_OWNER, 'admin')).status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(payload(calls[1]?.authorization.replace('Bearer ', '') ?? '')).toMatchObject({ sub: ALICE, role: 'member', use: 'run' });
    const started = (await held.client.query<{ count: number }>(`SELECT count(*)::int AS count FROM chats WHERE created_by = '${ALICE}'`)).rows[0]?.count;
    expect(started).toBe(2);
    expect((await api('POST', '/api/chats', { agent: AGENT, text: 'Hello' })).status).toBe(200);
    expect(await chatIds()).toHaveLength(1);
  });

  test('the reply of the agent ends the run, and a run that never ends reads as failed', async () => {
    const id = await add();
    const chat = ((await api('POST', `/api/routines/${id}/run`)).body as unknown as Page).runs[0]?.chat ?? '';
    const message = String(calls[0]?.ticket.msg);
    now += 5 * 60_000;
    expect((await page(id)).runs[0]).toMatchObject({ state: 'running' });
    now += 130 * 60_000;
    expect((await page(id)).runs[0]).toEqual({ chat, at: START, state: 'failed', error: 'The agent never finished this run.' });
    const res = await agentCall({ base, host } as never, ours, '/api/agents/chats/reply', { chat, message, reply: { parts: [{ type: 'text', text: 'Here is the report.' }], state: 'done', error: null } }, now);
    expect(res.status).toBe(200);
    expect((await page(id)).runs[0]).toEqual({ chat, at: START, state: 'done', error: null });
    expect((await listed())[0]).toMatchObject({ last: { chat, state: 'done' } });
  });

  test('a server that refuses or cannot be reached fails the run and says so in the chat', async () => {
    const id = await add();
    boxStatus = 403;
    const refused = ((await api('POST', `/api/routines/${id}/run`)).body as unknown as Page).runs[0];
    expect(refused).toMatchObject({ state: 'failed', error: "The agent's server refused the run (403)." });
    const opened = (await api('GET', `/api/chats/${refused?.chat ?? ''}`)).body.messages as { role: string; reply?: { state: string; error: string | null } }[];
    expect(opened.at(-1)).toMatchObject({ role: 'assistant' });
    now += 61_000;
    deps.localFetch = null;
    const closed = ((await api('POST', `/api/routines/${id}/run`)).body as unknown as Page).runs[0];
    expect(closed).toMatchObject({ state: 'failed', error: "The agent's server has no address Metro can reach." });
    now += 61_000;
    deps.localFetch = () => Promise.reject(new Error('connect ECONNREFUSED'));
    expect(((await api('POST', `/api/routines/${id}/run`)).body as unknown as Page).runs[0]).toMatchObject({ state: 'failed', error: "The agent's server did not answer." });
    expect(calls).toHaveLength(1);
  });

  test('the timer runs what is due once, moves the next run, and pauses a routine whose maker left', async () => {
    const daily = await add();
    const paused = await add({ title: 'Paused' });
    const orphan = await add({ title: 'From Bob' }, BOB);
    await api('PATCH', `/api/routines/${paused}`, { enabled: false });
    expect(await runDue(deps)).toBe(0);
    now = Date.parse('2026-12-17T08:31:00.000Z');
    await held.db.execute(sql`DELETE FROM memberships WHERE user_id = ${BOB}`);
    expect(await runDue(deps)).toBe(2);
    expect(await runDue(deps)).toBe(0);
    expect(calls).toHaveLength(1);
    expect((await page(daily)).routine).toMatchObject({ nextAt: Date.parse('2026-12-18T08:30:00.000Z'), lastAt: now, last: { state: 'running' } });
    expect((await page(daily)).runs).toHaveLength(1);
    expect((await page(paused)).runs).toEqual([]);
    expect((await page(orphan)).routine).toMatchObject({ enabled: false, paused: 'maker_left', nextAt: null });
    expect((await page(orphan)).runs).toEqual([]);
    expect((await api('POST', `/api/routines/${orphan}/run`, undefined, CAROL, TEST_OWNER, 'admin')).status).toBe(409);
    now = Date.parse('2026-12-20T12:00:00.000Z');
    expect(await runDue(deps)).toBe(1);
    expect((await page(daily)).runs).toHaveLength(2);
    expect((await page(daily)).routine.nextAt).toBe(Date.parse('2026-12-21T08:30:00.000Z'));
  });

  test('deleting a routine removes its runs, and only the newest runs are kept', async () => {
    const id = await add();
    for (let run = 0; run < 3; run += 1) {
      expect((await api('POST', `/api/routines/${id}/run`)).status).toBe(200);
      now += 61_000;
    }
    const before = (await page(id)).runs.map((run) => run.chat);
    expect(before).toHaveLength(3);
    expect(await pruneRuns(held.db, id, 2, now)).toBe(1);
    expect((await page(id)).runs.map((run) => run.chat)).toEqual(before.slice(0, 2));
    expect((await api('GET', `/api/chats/${before[2] ?? ''}`)).status).toBe(404);
    expect((await api('DELETE', `/api/routines/${id}`)).body).toEqual({ deleted: true });
    expect((await api('GET', `/api/routines/${id}`)).status).toBe(404);
    expect((await held.client.query('SELECT id FROM chats')).rows).toEqual([]);
    expect((await held.client.query('SELECT chat FROM routine_runs')).rows).toEqual([]);
  });

  test('an organization holds 100 routines at most', async () => {
    const id = await add();
    await held.db.execute(sql`INSERT INTO routines (id, owner, agent, created_by, title, prompt, rule, created_at, updated_at) SELECT 'rt' || lpad(n::text, 9, '0'), owner, agent, created_by, title, prompt, rule, 0, 0 FROM routines, generate_series(1, 99) AS n WHERE id = ${id}`);
    expect((await api('POST', '/api/routines', { agent: AGENT, title: 'T', prompt: 'P', rule: DAILY })).status).toBe(409);
  });
});

describe('the memory routine', () => {
  const asAdmin = (method: string, path: string, body?: unknown): Promise<Answer> => api(method, path, body, CAROL, TEST_OWNER, 'admin');

  test('every agent with a server gets one, once, made for the oldest admin, and it runs like any routine', async () => {
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${DAVE}, 'admin', 5, 5)`);
    expect(await addMemoryRoutines(deps)).toBe(1);
    expect(await addMemoryRoutines(deps)).toBe(0);
    const [made, ...rest] = await listed();
    expect(rest).toEqual([]);
    const rule = memoryRule(AGENT);
    expect(rule).toMatchObject({ every: 'day', hour: 0, zone: 'UTC' });
    const next = Date.parse('2026-12-18T00:00:00.000Z') + rule.minute * 60_000;
    expect((await page(made?.id ?? '')).routine).toMatchObject({ title: 'Memory', prompt: MEMORY_PROMPT, agent: AGENT, rule, enabled: true, manage: false, by: { id: CAROL, name: 'Carol' }, nextAt: next });
    now = next + 1_000;
    expect(await runDue(deps)).toBe(1);
    expect(calls.map((call) => call.text)).toEqual([MEMORY_PROMPT]);
    expect(calls[0]?.ticket).toMatchObject({ sub: CAROL });
  });

  test('a deleted one is not made again, and a paused or changed one stays as the admin left it', async () => {
    await addMemoryRoutines(deps);
    const [made] = await listed();
    expect((await asAdmin('PATCH', `/api/routines/${made?.id ?? ''}`, { enabled: false, title: 'Memory, weekly' })).body).toMatchObject({ routine: { enabled: false, title: 'Memory, weekly' } });
    expect(await addMemoryRoutines(deps)).toBe(0);
    expect(await listed()).toEqual([expect.objectContaining({ title: 'Memory, weekly' })]);
    expect((await asAdmin('DELETE', `/api/routines/${made?.id ?? ''}`)).body).toEqual({ deleted: true });
    expect(await addMemoryRoutines(deps)).toBe(0);
    expect(await listed()).toEqual([]);
  });

  test('an organization with no admin waits for one, and a moved agent gets a new one where it lands', async () => {
    await addAgent(held.db, OTHER, TEST_STRANGER);
    expect(await addMemoryRoutines(deps)).toBe(1);
    expect(await listed(DAVE, TEST_STRANGER)).toEqual([]);
    await held.db.transaction((tx) => moveAgentRows(tx, AGENT, TEST_OWNER, TEST_STRANGER, () => Promise.resolve()));
    expect(await listed()).toEqual([]);
    expect(await addMemoryRoutines(deps)).toBe(0);
    await held.db.execute(sql`UPDATE memberships SET role = 'admin' WHERE user_id = ${DAVE}`);
    expect(await addMemoryRoutines(deps)).toBe(2);
    const theirs = (await api('GET', '/api/routines', undefined, DAVE, TEST_STRANGER, 'admin')).body.routines as { title: string }[];
    expect(theirs.map((routine) => routine.title)).toEqual(['Memory', 'Memory']);
    expect(await listed(DAVE, TEST_STRANGER)).toEqual([]);
    expect((await held.client.query('SELECT id FROM agents WHERE memory_routine_at IS NULL ORDER BY id')).rows).toEqual([{ id: REMOTE }]);
  });
});
