import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import type { RemoteEvent } from '@metro-labs/http/connector-tools';
import { saveToolListing } from '@metro-labs/connectors/db/connector-tools';
import type { ConnectorRow } from '@metro-labs/connectors/db/connectors';
import { sealConnectorSecret } from '@metro-labs/connectors/model';
import { connectorAgents, connectors, itemGrants, organizations, roles } from '../src/db/schema.ts';
import { auth, request, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { startApi, type Api } from './org-connectors-fixture.ts';

const AGENT = 'agent000001';
const AT = '2026-12-30T00:00:00.000Z';
const TARGET = 'https://chat.example/mcp/path-secret-fixture';
const CHAT: RemoteEvent = { name: 'message.received', title: 'Message', description: '', delivery: ['webhook'], sender: { id: '/from/id', profile: { tool: 'get_profile', argument: 'user_id' } } };

type Answer = (id: string) => Record<string, unknown> | Promise<Record<string, unknown>>;

let held: TestDb;
let api: Api;
let now = Date.parse(AT);
let serial = 0;
let connector = '';
let status = 200;
let answer: Answer = (id) => ({ structuredContent: { name: `Person ${id}` } });
let asked: { name: string; arguments: Record<string, unknown> }[] = [];
let requests = 0;

async function vendor(_url: string, init?: RequestInit): Promise<Response> {
  requests += 1;
  if (status !== 200) return new Response('no', { status });
  if (init?.method === 'DELETE') return new Response(null, { status: 200 });
  const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { id?: number; method: string; params: { name: string; arguments: Record<string, unknown> } };
  if (body.id === undefined) return new Response(null, { status: 202 });
  if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'Chat' } } });
  asked.push(body.params);
  return Response.json({ jsonrpc: '2.0', id: body.id, result: await answer(String(body.params.arguments.user_id)) });
}

async function setUp(senders: string[], event = CHAT, readOnly = true): Promise<void> {
  serial += 1;
  connector = `conn${String(serial).padStart(7, '0')}`;
  const row: ConnectorRow = { id: connector, owner: TEST_OWNER, name: 'Chat', url: 'https://chat.example', auth: 'header', authGeneration: 'gen00000001', policy: null, secret: null, detail: null, createdBy: 'user_01TEST', createdAt: AT, updatedAt: AT };
  const key = api.deps.key();
  if (key === null) throw new Error('no key');
  await held.db.insert(connectors).values({ ...row, secret: sealConnectorSecret(key, row, { kind: 'header', name: 'Authorization', value: 'Bearer vendor-secret-fixture', targetUrl: TARGET }) });
  await held.db.insert(connectorAgents).values({ connector, agent: AGENT, createdBy: 'user_01TEST', createdAt: AT, senders: JSON.stringify(senders) });
  await saveToolListing(held.db, connector, { tools: [{ name: 'get_profile', title: 'Get a profile', description: '', readOnly }], icons: [], events: [event], listedAt: now, failure: null, failedAt: 0 });
}

const read = async (owner = TEST_OWNER, role: 'admin' | 'member' = 'admin'): Promise<Response> => request(`${api.base}/api/connectors/${connector}/agents/${AGENT}/people`, 'GET', await auth(owner, role));

const agentsShown = async (role: 'admin' | 'member'): Promise<unknown[]> => {
  const headers = await auth(TEST_OWNER, role);
  const one = (await (await request(`${api.base}/api/connectors/${connector}`, 'GET', headers)).json()) as { agents: { id: string; senders: string[] }[] };
  const all = (await (await request(`${api.base}/api/connectors`, 'GET', headers)).json()) as { connectors: { agents: { id: string; senders: string[] }[] }[] };
  return [one.agents, all.connectors[0]?.agents].map((rows) => rows?.map((row) => [row.id, row.senders]));
};

const people = async (): Promise<unknown> => {
  const response = await read();
  expect(response.status).toBe(200);
  return ((await response.json()) as { senders: unknown }).senders;
};

beforeAll(async () => {
  held = await testDb();
  api = await startApi(() => held.db, () => now, vendor);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addAgent(held.db, AGENT, TEST_OWNER);
  status = 200;
  asked = [];
  requests = 0;
  answer = (id) => ({ structuredContent: { name: `Person ${id}` } });
}, PGLITE_STEP_MS);

afterAll(async () => {
  await api.close();
  await held.close();
});

test('each listed person is asked for once in ten minutes, and never a domain', async () => {
  await setUp(['1', '@example.com', '2']);
  answer = (id) => ({ structuredContent: { name: `Person ${id}`, username: id === '1' ? 'one' : '', avatar: 'https://files.example/a.jpg' } });
  const wanted = [{ id: '1', name: 'Person 1', handle: '@one', avatar: 'https://files.example/a.jpg' }, { id: '2', name: 'Person 2', avatar: 'https://files.example/a.jpg' }];
  expect(await people()).toEqual(wanted);
  expect(asked).toEqual([{ name: 'get_profile', arguments: { user_id: '1' } }, { name: 'get_profile', arguments: { user_id: '2' } }]);
  expect(await people()).toEqual(wanted);
  expect(asked).toHaveLength(2);
  now += 601_000;
  expect(await people()).toEqual(wanted);
  expect(asked).toHaveLength(4);
});

test('a person the connector cannot name is left out, and the others still show', async () => {
  await setUp(['1', '2', '3', '4', '5', '6']);
  const answers: Record<string, Record<string, unknown>> = {
    1: { isError: true, structuredContent: { name: 'Not found' } },
    2: { content: [] },
    3: { structuredContent: { name: 7, username: null, avatar: 'http://files.example/a.jpg' } },
    4: { structuredContent: { name: 'A\u0000B', avatar: 'javascript:alert(1)' } },
    5: { structuredContent: { name: 'Bearer vendor-secret-fixture', username: 'five', avatar: 'https://files.example/vendor-secret-fixture' } },
  };
  answer = (id) => answers[id] ?? { structuredContent: { name: 'x'.repeat(5_000) } };
  expect(await people()).toEqual([{ id: '4', name: 'A B' }, { id: '5', handle: '@five' }, { id: '6', name: 'x'.repeat(200) }]);
});

test('a connector that is down or signed out answers no names, not an error', async () => {
  await setUp(['1']);
  for (const code of [401, 500]) {
    status = code;
    expect(await people()).toEqual([]);
  }
  status = 200;
  expect(await people()).toEqual([{ id: '1', name: 'Person 1' }]);
});

test('a connector that never answers holds the page 8 seconds at most, and keeps the names it gave', async () => {
  await setUp(['1', '2']);
  const slow = { ...api.deps, fetch: (url: string, init?: RequestInit) => (typeof init?.body === 'string' && init.body.includes('"user_id":"2"') ? new Promise<Response>((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(new Error('stopped')); }); }) : vendor(url, init)) };
  const { connectorPeople } = await import('../src/connectors/people.ts');
  const from = Date.now();
  expect(await connectorPeople(slow, TEST_OWNER, connector, AGENT)).toEqual({ senders: [{ id: '1', name: 'Person 1' }] });
  expect(Date.now() - from).toBeLessThan(9_500);
}, 15_000);

test('nothing is asked when the list names nobody or the connector declares no read tool for it', async () => {
  for (const senders of [[], ['*'], ['@example.com']]) {
    await setUp(senders);
    expect(await people()).toEqual([]);
  }
  await setUp(['1'], { ...CHAT, sender: { id: '/from/id' } });
  expect(await people()).toEqual([]);
  await setUp(['1'], CHAT, false);
  expect(await people()).toEqual([]);
  await setUp(['1'], { ...CHAT, sender: { id: '/from/id', profile: { tool: 'delete_person', argument: 'user_id' } } });
  expect(await people()).toEqual([]);
  expect(requests).toBe(0);
});

test('50 people are asked at most, 4 at a time', async () => {
  await setUp(Array.from({ length: 60 }, (_unused, at) => String(at + 1)));
  let running = 0;
  let most = 0;
  answer = async (id) => {
    running += 1;
    most = Math.max(most, running);
    await Bun.sleep(1);
    running -= 1;
    return { structuredContent: { name: id } };
  };
  expect(await people()).toHaveLength(50);
  expect([asked.length, most]).toEqual([50, 4]);
});

test('another organization, and a member it is not shared with, learn nothing', async () => {
  await setUp(['1']);
  expect((await read(TEST_STRANGER)).status).toBe(404);
  expect((await read(TEST_OWNER, 'member')).status).toBe(404);
  expect(requests).toBe(0);
});

test('a member who may open the connector but not the agent does not learn who writes to that agent', async () => {
  await setUp(['1']);
  await held.db.insert(organizations).values({ id: TEST_OWNER, slug: 'test', name: 'Test', createdAt: AT, updatedAt: AT }).onConflictDoNothing();
  await held.db.insert(roles).values({ id: 'role_everyone', owner: TEST_OWNER, name: 'Everyone', builtin: 'everyone', createdAt: now, updatedAt: now });
  await held.db.insert(itemGrants).values({ id: 'grant000001', owner: TEST_OWNER, connector, role: 'role_everyone', createdAt: now });
  expect((await read(TEST_OWNER, 'member')).status).toBe(404);
  expect(requests).toBe(0);
  expect(await agentsShown('member')).toEqual([[], []]);
  expect(await agentsShown('admin')).toEqual([[[AGENT, ['1']]], [[AGENT, ['1']]]]);
  await held.db.insert(itemGrants).values({ id: 'grant000002', owner: TEST_OWNER, agent: AGENT, role: 'role_everyone', createdAt: now });
  expect((await read(TEST_OWNER, 'member')).status).toBe(200);
  expect(await agentsShown('member')).toEqual([[[AGENT, ['1']]], [[AGENT, ['1']]]]);
});
