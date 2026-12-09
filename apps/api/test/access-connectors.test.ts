import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomInt } from 'node:crypto';
import { approvalStore } from '@metro-labs/connectors/db/mcp-approvals';
import { recordCall, type NewMcpCall } from '@metro-labs/connectors/db/mcp-calls';
import { sealApprovalPreview } from '@metro-labs/connectors/memory-seal';
import { handleRemoteAgentsRequest } from '../src/agents/remote-api.ts';
import { connectors, memoryStores } from '../src/db/schema.ts';
import { asUser, BOSS, DIRECT, expectedFor, PLAIN, SALES, seedPeople, shareFour, sortedIds, type People, type Shared } from './access-fixture.ts';
import { testKeys, TEST_OWNER } from './identity-helper.ts';
import { addAgent, addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { startApi, type Api } from './org-connectors-fixture.ts';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const AGENT = 'agent000001';
const REMOTE = 'remote00001';
const STORE = 'store000001';
const IDS: Shared = { open: 'conn000open', role: 'conn000role', own: 'conn0000own', hidden: 'conn0hidden' };
const EVERYBODY = [BOSS, PLAIN, SALES, DIRECT];

let held: TestDb;
let api: Api;
let remote: Server;
let remoteBase = '';
let people: People;
const seal = randomBytes(32);

const get = async (base: string, path: string, user: string): Promise<Response> => fetch(`${base}${path}`, { headers: { authorization: await asUser(user, TEST_OWNER) } });

const json = async <T>(base: string, path: string, user: string): Promise<T> => {
  const res = await get(base, path, user);
  expect([path, res.status]).toEqual([path, 200]);
  return (await res.json()) as T;
};

const call = (patch: Partial<NewMcpCall>): NewMcpCall => ({ id: 'call0000000', owner: TEST_OWNER, agent: AGENT, connector: IDS.open, connectorKey: 'open', connectorName: 'Open', tool: 'search', outcome: 'ok', ms: 100, at: NOW - 60_000, ...patch });

beforeAll(async () => {
  held = await testDb();
  api = await startApi(() => held.db, () => NOW, () => Promise.reject(new Error('no vendor in this test')));
  const keys = await testKeys();
  remote = createServer((req, res) => {
    if (!handleRemoteAgentsRequest(req, res, { keys, db: () => held.db, now: () => NOW, seal: () => seal })) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => {
    remote.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  remoteBase = `http://127.0.0.1:${String((remote.address() as AddressInfo).port)}`;
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  people = await seedPeople(held.db, TEST_OWNER);
  await addAgent(held.db, AGENT, TEST_OWNER);
  await addRemoteAgent(held.db, REMOTE, TEST_OWNER, 'Laptop');
  const at = '2026-12-09T09:00:00.000Z';
  await held.db.insert(connectors).values(Object.entries(IDS).map(([name, id]) => ({ id, owner: TEST_OWNER, name: `Connector ${name}`, url: `https://${name}.example.com`, auth: 'none' as const, createdBy: BOSS, createdAt: at, updatedAt: at })));
  await held.db.insert(memoryStores).values({ id: STORE, owner: TEST_OWNER, name: 'Handbook', slug: 'handbook', createdAt: NOW, createdBy: BOSS });
  await shareFour(held.db, TEST_OWNER, people, 'connector', IDS);
}, PGLITE_STEP_MS);

afterAll(async () => {
  remote.close();
  await api.close();
  await held.close();
});

describe('connectors a member is allowed', () => {
  test('the list holds what Everyone, a role or the member was given, and an admin sees every connector', async () => {
    for (const user of EVERYBODY) {
      const listed = await json<{ connectors: { id: string }[] }>(api.base, '/api/connectors', user);
      expect([user, sortedIds(listed.connectors)]).toEqual([user, expectedFor(user, IDS)]);
    }
  });

  test('a connector not allowed answers 404 like one that does not exist, its tools included', async () => {
    for (const user of EVERYBODY) {
      for (const id of Object.values(IDS)) {
        const status = (await get(api.base, `/api/connectors/${id}`, user)).status;
        expect([user, id, status]).toEqual([user, id, expectedFor(user, IDS).includes(id) ? 200 : 404]);
      }
    }
    for (const user of [PLAIN, SALES, DIRECT]) expect((await get(api.base, `/api/connectors/${IDS.hidden}/tools`, user)).status).toBe(404);
    expect(await (await get(api.base, `/api/connectors/${IDS.hidden}`, PLAIN)).json()).toEqual(await (await get(api.base, '/api/connectors/conn0absent', PLAIN)).json());
  });
});

describe('connector activity a member sees', () => {
  test('rows, counts, the chart and the breakdown hold only the allowed connectors; an admin sees every call', async () => {
    const rows = [
      call({ id: 'callopen001' }),
      call({ id: 'callopen002', outcome: 'vendor_error' }),
      call({ id: 'callrole001', connector: IDS.role, connectorKey: 'role', connectorName: 'Role' }),
      call({ id: 'callhide001', connector: IDS.hidden, connectorKey: 'hidden', connectorName: 'Hidden' }),
      call({ id: 'callhide002', connector: IDS.hidden, connectorKey: 'hidden', connectorName: 'Hidden', outcome: 'blocked' }),
      call({ id: 'callnone001', connector: null, connectorKey: 'jira', connectorName: null, outcome: 'not_found' }),
    ];
    for (const row of rows) await recordCall(held.db, row);
    const feed = async (user: string, query = ''): Promise<string[]> => (await json<{ calls: { id: string }[] }>(api.base, `/api/connectors/activity${query}`, user)).calls.map((one) => one.id).sort();
    expect(await feed(PLAIN)).toEqual(['callopen001', 'callopen002']);
    expect(await feed(SALES)).toEqual(['callopen001', 'callopen002', 'callrole001']);
    expect(await feed(PLAIN, `?connector=${IDS.hidden}`)).toEqual([]);
    expect(await feed(BOSS)).toEqual(rows.map((row) => row.id).sort());
    interface Stats { totals: { total: number; failed: number; blocked: number }; connectors: { key: string; total: number }[]; buckets: { total: number; byConnector: Record<string, unknown> }[] }
    const plain = await json<Stats>(api.base, '/api/connectors/activity/stats', PLAIN);
    expect(plain.totals).toMatchObject({ total: 2, failed: 1, blocked: 0 });
    expect(plain.connectors.map((one) => [one.key, one.total])).toEqual([[IDS.open, 2]]);
    expect(plain.buckets.reduce((sum, bucket) => sum + bucket.total, 0)).toBe(2);
    expect(plain.buckets.flatMap((bucket) => Object.keys(bucket.byConnector))).not.toContain(IDS.hidden);
    expect((await json<Stats>(api.base, `/api/connectors/activity/stats?connector=${IDS.hidden}`, PLAIN)).totals.total).toBe(0);
    expect((await json<Stats>(api.base, '/api/connectors/activity/stats', BOSS)).totals).toMatchObject({ total: 6, blocked: 1 });
  });
});

describe('approvals of an agent without a server', () => {
  const ask = async (connector: string, tool: string, preview = '{"q":"x"}'): Promise<string> =>
    (await approvalStore(() => held.db).request({ agent: REMOTE, owner: TEST_OWNER }, { connector, tool, digest: `digest-${tool}`.padEnd(43, 'x'), preview }, NOW)).id;

  test('a member sees and answers only those of a connector or a collection they are allowed; an admin all of them', async () => {
    const open = await ask(IDS.open, 'open_tool');
    const hidden = await ask(IDS.hidden, 'hidden_tool');
    const digest = 'digest-store'.padEnd(43, 'x');
    const store = (await approvalStore(() => held.db).request({ agent: REMOTE, owner: TEST_OWNER }, { connector: `memory:${STORE}`, tool: 'create', digest, preview: sealApprovalPreview(seal, TEST_OWNER, STORE, digest, '{"path":"a.md"}') }, NOW)).id;
    const listed = async (user: string): Promise<string[]> => (await json<{ approvals: { id: string }[] }>(remoteBase, `/api/agents/${REMOTE}/approvals`, user)).approvals.map((one) => one.id).sort();
    expect(await listed(PLAIN)).toEqual([open]);
    expect(await listed(BOSS)).toEqual([open, hidden, store].sort());
    const answer = async (id: string, user: string): Promise<number> =>
      (await fetch(`${remoteBase}/api/agents/${REMOTE}/approvals/${id}`, { method: 'POST', headers: { authorization: await asUser(user, TEST_OWNER), 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'allow' }) })).status;
    expect(await answer(hidden, PLAIN)).toBe(404);
    expect(await answer(store, DIRECT)).toBe(404);
    expect(await answer(open, PLAIN)).toBe(200);
    expect(await answer(hidden, BOSS)).toBe(200);
    expect(await listed(BOSS)).toEqual([store]);
  });
});
