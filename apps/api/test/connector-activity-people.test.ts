import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { recordCall, type NewMcpCall } from '@metro-labs/connectors/db/mcp-calls';
import { connectors, users } from '../src/db/schema.ts';
import { openAgents } from './everyone-fixture.ts';
import { asUser, BOSS, PLAIN, SALES, seedPeople, grant } from './access-fixture.ts';
import { TEST_OWNER } from './identity-helper.ts';
import { addAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { startApi, type Api } from './org-connectors-fixture.ts';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const AGENT = 'agent000001';
const OPEN = 'conn000open';
const HIDDEN = 'conn0hidden';

let held: TestDb;
let api: Api;

interface Call {
  id: string;
  agent: string | null;
  user?: string;
  agentName?: string;
}

interface Stats {
  totals: { total: number };
}

const get = async (path: string, user = BOSS): Promise<Response> => fetch(`${api.base}${path}`, { headers: { authorization: await asUser(user, TEST_OWNER) } });

async function json<T>(path: string, user = BOSS): Promise<T> {
  const res = await get(path, user);
  expect([path, res.status]).toEqual([path, 200]);
  return (await res.json()) as T;
}

const feed = async (query = '', user = BOSS): Promise<Call[]> => (await json<{ calls: Call[] }>(`/api/connectors/activity${query}`, user)).calls;
const ids = async (query = '', user = BOSS): Promise<string[]> => (await feed(query, user)).map((call) => call.id).sort();
const total = async (query = '', user = BOSS): Promise<number> => (await json<Stats>(`/api/connectors/activity/stats${query}`, user)).totals.total;

const call = (patch: Partial<NewMcpCall>): NewMcpCall => ({ id: 'call0000000', owner: TEST_OWNER, agent: AGENT, userId: null, connector: OPEN, connectorKey: 'open', connectorName: 'Open', tool: 'search', outcome: 'ok', ms: 100, at: NOW - 60_000, ...patch });

beforeAll(async () => {
  held = await testDb();
  api = await startApi(() => held.db, () => NOW, () => Promise.reject(new Error('no vendor in this test')));
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  const people = await seedPeople(held.db, TEST_OWNER);
  await held.db.update(users).set({ name: 'Sam Sales' }).where(eq(users.id, SALES));
  await addAgent(held.db, AGENT, TEST_OWNER);
  const at = '2026-12-09T09:00:00.000Z';
  await held.db.insert(connectors).values([OPEN, HIDDEN].map((id) => ({ id, owner: TEST_OWNER, name: id, url: `https://${id}.example.com`, auth: 'none' as const, createdBy: BOSS, createdAt: at, updatedAt: at })));
  await grant(held.db, TEST_OWNER, { kind: 'connector', id: OPEN }, people.everyone);
  for (const row of [
    call({ id: 'callagent01' }),
    call({ id: 'callperson1', agent: null, userId: SALES }),
    call({ id: 'callperson2', agent: null, userId: SALES, connector: HIDDEN, connectorKey: 'hidden', connectorName: 'Hidden' }),
    call({ id: 'callplain01', agent: null, userId: PLAIN }),
  ])
    await recordCall(held.db, row);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await api.close();
  await held.close();
});

describe("a person's own calls in the activity", () => {
  test('the feed lists them with the person and no agent, and the stats count them', async () => {
    const person = (await feed()).find((one) => one.id === 'callperson1');
    expect(person).toMatchObject({ agent: null, user: SALES, agentName: 'Sam Sales' });
    expect(await ids()).toEqual(['callagent01', 'callperson1', 'callperson2', 'callplain01']);
    expect(await total()).toBe(4);
  });

  test('people=1 keeps only them, an agent keeps only its own, and both at once are refused', async () => {
    expect(await ids('?people=1')).toEqual(['callperson1', 'callperson2', 'callplain01']);
    expect(await total('?people=1')).toBe(3);
    expect(await ids(`?agent=${AGENT}`)).toEqual(['callagent01']);
    expect(await total(`?agent=${AGENT}`)).toBe(1);
    expect(await ids(`?people=1&connector=${OPEN}`)).toEqual(['callperson1', 'callplain01']);
    for (const query of [`?agent=${AGENT}&people=1`, '?people=yes']) {
      expect((await get(`/api/connectors/activity${query}`)).status).toBe(400);
      expect((await get(`/api/connectors/activity/stats${query}`)).status).toBe(400);
    }
  });

  test("a member sees and counts only their own, on connectors they are allowed, never another member's; an admin sees everyone's", async () => {
    expect(await ids('', PLAIN)).toEqual(['callagent01', 'callplain01']);
    expect(await ids('?people=1', PLAIN)).toEqual(['callplain01']);
    expect(await total('', PLAIN)).toBe(2);
    expect(await total('?people=1', PLAIN)).toBe(1);
    expect(await ids(`?connector=${OPEN}`, PLAIN)).toEqual(['callagent01', 'callplain01']);
    expect(await ids('', SALES)).toEqual(['callagent01', 'callperson1']);
    expect(await total('?people=1', SALES)).toBe(1);
    expect(await ids('?people=1', BOSS)).toEqual(['callperson1', 'callperson2', 'callplain01']);
    expect(await total('?people=1', BOSS)).toBe(3);
  });
});
