import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { MCP_PATHS } from '@metro-labs/http/mcp-server-protocol';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { agents } from '@metro-labs/connectors/db/schema';
import { handleRequest, mcpDeps } from '../src/app.ts';
import { addConnector, APP_URL, assign, enrollAgent, headerSecret, HOST, listen, MASTER, PGLITE_START_MS, rewrite, rpc, signed, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { BOSS, grant, memberKey, PLAIN, seedPeople, toEveryone } from './member-fixture.ts';
import { RoundTrips } from './round-trips.ts';
import { addSkill, manifest } from './skills-fixture.ts';
import { startVendor, type FakeVendor } from './vendor.ts';

const BOX = 'agent000001';
const REMOTE = 'remote00001';
const NOTION = 'conn0000001';
const LINEAR = 'conn0000002';

const SEQUENTIAL_TRIPS = {
  'box ping': 1,
  'box tools/list, first of the process': 3,
  'box tools/list': 1,
  'box tool_search': 1,
  'box tool_call allowed': 1,
  'box tool_call allowed, body over 64 KiB': 2,
  'box list_connectors': 1,
  'box skill': 1,
  'box skills/list': 1,
  'box resources/read of SKILL.md': 2,
  'box tool_call Ask, new': 3,
  'box tool_call Ask, waiting': 2,
  'box tool_call approved': 2,
  'box chat tool_call allowed': 2,
  'box chat tool_search': 2,
  'access key tool_search': 1,
  'access key tool_call allowed': 1,
  'admin member tool_call allowed': 2,
  'member tool_search': 2,
  'member tool_call allowed': 2,
};

let held: TestDb;
let trips: RoundTrips;
let vendor: FakeVendor;
let app: TestApp;
let box: TestAgent;
let key = '';

const search = { query: 'select:notion.search' };
const allowed = { calls: [{ tool: 'notion.search', arguments: { query: 'roadmap' } }] };
const asked = (page: string): unknown => ({ calls: [{ tool: 'notion.update_page', arguments: { page_id: page } }] });
const chat = { 'box.metro/chat': { users: [PLAIN] } };
const padding = { jsonrpc: '2.0', method: 'notifications/initialized', params: { padding: 'x'.repeat(70_000) } };

const message = (name: string, args: unknown, meta?: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) } });
const send = async (token: string, body: unknown): Promise<unknown> => (await rpc(app, token, body)).json();
const call = (token: string, name: string, args: unknown, meta?: Record<string, unknown>): Promise<unknown> => send(token, message(name, args, meta));
const modern = async (token: string, method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const res = await rpc(app, token, { jsonrpc: '2.0', id: 4, method, params: { ...params, _meta } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(typeof params.uri === 'string' ? { 'mcp-name': params.uri } : {}) });
  expect(res.status).toBe(200);
  return res.json();
};
const warmed = (token: string, name: string, args: unknown, meta?: Record<string, unknown>): Promise<number> => trips.warmed(() => call(token, name, args, meta));

async function answered(id: string): Promise<void> {
  const request = signed(box, MCP_PATHS.answer, { id, decision: 'allow' });
  await fetch(`${app.base}${MCP_PATHS.answer}`, { method: 'POST', body: request.body, headers: request.headers });
}

async function approvalOf(page: string): Promise<string> {
  const pending = (await call(box.token, 'tool_call', asked(page))) as { result: { _meta: Record<string, string[] | undefined> } };
  return pending.result._meta['box.metro/approvals']?.[0] ?? '';
}

beforeAll(async () => {
  held = await testDb();
  trips = new RoundTrips(held.client);
  vendor = await startVendor();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await seedPeople(held.db);
  box = await enrollAgent(held.db, BOX);
  await held.db.insert(agents).values({ id: REMOTE, owner: box.row.owner, kind: 'remote', host: null, name: 'Laptop', addedAt: '2026-12-18T00:00:00.000Z', slug: REMOTE });
  key = (await createAgentToken(held.db, { owner: box.row.owner, agent: REMOTE, label: 'Laptop', createdBy: 'user_01TEST', now: Date.now() })).token;
  await addConnector(held.db, NOTION, 'Notion', headerSecret(), { policy: JSON.stringify({ tools: { update_page: 'ask' } }) });
  await addConnector(held.db, LINEAR, 'Linear', headerSecret());
  for (const agent of [BOX, REMOTE]) for (const connector of [NOTION, LINEAR]) await assign(held.db, connector, agent);
  await grant(held.db, { connector: NOTION }, toEveryone, '{}');
  await addSkill(held.db, { id: 'skill000001', name: 'report', files: [{ path: 'SKILL.md', bytes: manifest('report') }], agents: [BOX] });
  const fetchImpl = rewrite(vendor.base);
  const deps = mcpDeps({ key: MASTER, db: () => trips.db, publicHost: HOST, appUrl: APP_URL, fetch: fetchImpl, callFetch: fetchImpl });
  const started = await listen((req, res) => {
    res.on('finish', () => {
      trips.answered();
    });
    handleRequest(req, res, deps);
  });
  app = { deps, base: started.base, close: started.close };
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await vendor.close();
  await held.close();
});

describe('database round trips per request', () => {
  test('no path waits on more sequential queries than pinned here', async () => {
    const seen: Record<string, number> = {};
    seen['box ping'] = await trips.measure(() => send(box.token, { jsonrpc: '2.0', id: 1, method: 'ping' }));
    seen['box tools/list, first of the process'] = await trips.measure(() => send(box.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    seen['box tools/list'] = await trips.warmed(() => send(box.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    seen['box tool_search'] = await warmed(box.token, 'tool_search', search);
    seen['box tool_call allowed'] = await warmed(box.token, 'tool_call', allowed);
    seen['box tool_call allowed, body over 64 KiB'] = await trips.warmed(() => send(box.token, [message('tool_call', allowed), padding]));
    seen['box list_connectors'] = await warmed(box.token, 'list_connectors', {});
    seen['box skill'] = await warmed(box.token, 'skill', { name: 'report' });
    seen['box skills/list'] = await trips.warmed(() => modern(box.token, 'skills/list'));
    seen['box resources/read of SKILL.md'] = await trips.warmed(() => modern(box.token, 'resources/read', { uri: 'skill://report/SKILL.md' }));
    seen['box tool_call Ask, new'] = await trips.measure(() => call(box.token, 'tool_call', asked('p2')));
    seen['box tool_call Ask, waiting'] = await trips.measure(() => call(box.token, 'tool_call', asked('p2')));
    const id = await approvalOf('p3');
    await answered(id);
    seen['box tool_call approved'] = await trips.measure(() => call(box.token, 'tool_call', { calls: [{ tool: 'notion.update_page', arguments: { page_id: 'p3' }, approval: id }] }));
    seen['box chat tool_call allowed'] = await warmed(box.token, 'tool_call', allowed, chat);
    seen['box chat tool_search'] = await warmed(box.token, 'tool_search', search, chat);
    seen['access key tool_search'] = await warmed(key, 'tool_search', search);
    seen['access key tool_call allowed'] = await warmed(key, 'tool_call', allowed);
    seen['admin member tool_call allowed'] = await warmed((await memberKey(held.db, BOSS)).key, 'tool_call', allowed);
    const plain = (await memberKey(held.db, PLAIN)).key;
    seen['member tool_search'] = await warmed(plain, 'tool_search', search);
    seen['member tool_call allowed'] = await warmed(plain, 'tool_call', allowed);
    expect(seen).toEqual(SEQUENTIAL_TRIPS);
  }, 60_000);
});
