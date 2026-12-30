import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { eq } from 'drizzle-orm';
import { agentsReached } from '@metro-labs/connectors/db/agent-access';
import { leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import { askerAccess, askersMayUseGateway } from '@metro-labs/connectors/db/asker-access';
import type { Session } from '@metro-labs/http/user-token';
import { itemBlocks, itemGrants, connectors, skills } from '../src/db/schema.ts';
import { accessOf } from '../src/roles/access.ts';
import { handleRolesApiRequest } from '../src/roles/api.ts';
import { asUser, BOSS, DIRECT, grant, PLAIN, SALES, seedPeople, type People } from './access-fixture.ts';
import { everyoneRole } from './everyone-fixture.ts';
import { serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const START = Date.parse('2026-12-31T07:00:00.000Z');
const AGENT = 'agent000001';
const THEIRS = 'agent000009';
const CONNECTOR = 'conn0000001';
const SKILL = 'skill000001';
const seat = (last: string): string => `om_01ACCESS${'0'.repeat(17)}${last}`;
const SEAT = { [BOSS]: seat('A'), [PLAIN]: seat('B'), [SALES]: seat('C'), [DIRECT]: seat('D') } as Record<string, string>;

interface Row {
  item: { kind: string; id?: string };
  own: boolean;
  roles: string[];
  blocked: boolean;
}

interface Answer {
  status: number;
  items: Row[];
  blocked: string[];
}

let held: TestDb;
let server: Server;
let base = '';
let people: People;

const sessionOf = (user: string): Session => ({ userId: user, sessionId: 'session', organization: TEST_OWNER, role: user === BOSS ? 'admin' : 'member', expiresAt: START });

async function call(method: string, path: string, body?: unknown, user = BOSS): Promise<Answer> {
  const res = await fetch(`${base}/api/grants/${path}`, { method, headers: { authorization: await asUser(user, TEST_OWNER), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, ...((await res.json()) as Omit<Answer, 'status'>) };
}

const turn = (user: string, item: string, on: unknown, by = BOSS): Promise<Answer> => call('PUT', `members/${SEAT[user] ?? ''}/${item}`, { on }, by);
const rowOf = (answer: Answer, kind: string): Row | undefined => answer.items.find((row) => row.item.kind === kind);
const reach = (user: string) => accessOf(held.db, sessionOf(user));

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  ({ server, base } = await serve((req, res) => handleRolesApiRequest(req, res, { keys, db: () => held.db, now: () => START })));
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  people = await seedPeople(held.db, TEST_OWNER);
  await everyoneRole(held.db, TEST_STRANGER);
  await addAgent(held.db, AGENT, TEST_OWNER);
  await addAgent(held.db, THEIRS, TEST_STRANGER);
  await held.db.insert(connectors).values({ id: CONNECTOR, owner: TEST_OWNER, name: 'Notion', url: 'https://notion.example.com', auth: 'none', createdBy: BOSS, createdAt: 'now', updatedAt: 'now' });
  await held.db.insert(skills).values({ id: SKILL, owner: TEST_OWNER, name: 'report', description: '', origin: 'page', revision: 1, createdBy: BOSS, createdAt: START, updatedAt: START });
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('what one member can use, on one page', () => {
  test('turning off an item everyone has stops it for that member alone, everywhere, and turning it on gives it back', async () => {
    await grant(held.db, TEST_OWNER, { kind: 'agent', id: AGENT }, people.everyone);
    await grant(held.db, TEST_OWNER, { kind: 'connector', id: CONNECTOR }, people.everyone);
    await grant(held.db, TEST_OWNER, { kind: 'skill', id: SKILL }, people.everyone);
    await grant(held.db, TEST_OWNER, { kind: 'gateway' }, people.everyone);
    for (const item of [`agent/${AGENT}`, `connector/${CONNECTOR}`, `skill/${SKILL}`, 'gateway']) expect((await turn(PLAIN, item, false)).status).toBe(200);

    const off = await reach(PLAIN);
    expect([off.agents.size, off.connectors.size, off.skills.size, off.gateway]).toEqual([0, 0, 0, false]);
    expect(await agentsReached(held.db, TEST_OWNER, PLAIN)).toEqual([]);
    expect(await askersMayUseGateway(held.db, TEST_OWNER, [PLAIN])).toBe(false);
    const asked = await askerAccess(held.db, TEST_OWNER, [PLAIN]);
    expect([asked?.connectors.size, asked?.skills.size]).toEqual([0, 0]);
    expect((await reach(DIRECT)).agents.has(AGENT)).toBe(true);
    expect(await askersMayUseGateway(held.db, TEST_OWNER, [DIRECT])).toBe(true);

    const answer = await turn(PLAIN, `agent/${AGENT}`, true);
    expect(rowOf(answer, 'agent')).toEqual({ item: { kind: 'agent', id: AGENT }, own: false, roles: [people.everyone.id], blocked: false });
    expect((await reach(PLAIN)).agents.has(AGENT)).toBe(true);
    expect((await reach(PLAIN)).connectors.size).toBe(0);
  });

  test('an item the member has through a role and by themselves goes off whole; one nobody gave goes on for them alone', async () => {
    await grant(held.db, TEST_OWNER, { kind: 'connector', id: CONNECTOR }, people.sales);
    await grant(held.db, TEST_OWNER, { kind: 'connector', id: CONNECTOR }, { kind: 'member', id: SEAT[SALES] ?? '' });
    expect(rowOf(await call('GET', `members/${SEAT[SALES] ?? ''}`), 'connector')).toMatchObject({ own: true, roles: [people.sales.id], blocked: false });
    expect(rowOf(await turn(SALES, `connector/${CONNECTOR}`, false), 'connector')).toMatchObject({ own: true, blocked: true });
    expect((await reach(SALES)).connectors.size).toBe(0);

    expect(rowOf(await turn(PLAIN, `agent/${AGENT}`, true), 'agent')).toMatchObject({ own: true, roles: [], blocked: false });
    expect((await reach(DIRECT)).agents.size).toBe(0);
    expect(rowOf(await turn(PLAIN, `agent/${AGENT}`, false), 'agent')).toBeUndefined();
    expect(await held.db.select().from(itemBlocks).where(eq(itemBlocks.member, SEAT[PLAIN] ?? ''))).toEqual([]);
  });

  test('turning on what is on already keeps its own rule', async () => {
    const path = `connector/${CONNECTOR}/${SEAT[DIRECT] ?? ''}`;
    expect((await call('PUT', path, { policy: { write: 'ask' } })).status).toBe(200);
    await turn(DIRECT, `connector/${CONNECTOR}`, true);
    expect((await held.db.select({ policy: itemGrants.policy }).from(itemGrants))[0]?.policy).toBe(JSON.stringify({ write: 'ask' }));
  });

  test('a rule set for one member survives off and on, and off still stops it', async () => {
    const path = `connector/${CONNECTOR}`;
    const rule = async (): Promise<(string | null)[]> => (await held.db.select({ policy: itemGrants.policy }).from(itemGrants).where(eq(itemGrants.member, SEAT[DIRECT] ?? ''))).map((row) => row.policy);
    for (const role of [null, people.everyone]) {
      if (role !== null) await grant(held.db, TEST_OWNER, { kind: 'connector', id: CONNECTOR }, role);
      await call('PUT', `${path}/${SEAT[DIRECT] ?? ''}`, { policy: { write: 'ask' } });
      expect(rowOf(await turn(DIRECT, path, false), 'connector')).toMatchObject({ own: true, blocked: true });
      expect((await reach(DIRECT)).connectors.size).toBe(0);
      expect((await askerAccess(held.db, TEST_OWNER, [DIRECT]))?.connectors.size).toBe(0);
      await turn(DIRECT, path, true);
      expect(await rule()).toEqual([JSON.stringify({ write: 'ask' })]);
      expect((await reach(DIRECT)).connectors.has(CONNECTOR)).toBe(true);
    }
  });

  test('the page of the item names who it is off for, and adding them there turns it on again', async () => {
    await grant(held.db, TEST_OWNER, { kind: 'agent', id: AGENT }, people.everyone);
    await turn(PLAIN, `agent/${AGENT}`, false);
    expect((await call('GET', `agent/${AGENT}`)).blocked).toEqual([SEAT[PLAIN] ?? '']);
    expect((await call('PUT', `agent/${AGENT}/${SEAT[PLAIN] ?? ''}`, {})).blocked).toEqual([]);
    expect((await reach(PLAIN)).agents.has(AGENT)).toBe(true);
  });

  test('only an admin reads or changes it, only for a member of the organization, and an admin always has everything', async () => {
    expect((await call('GET', `members/${SEAT[PLAIN] ?? ''}`, undefined, PLAIN)).status).toBe(403);
    expect((await turn(PLAIN, `agent/${AGENT}`, true, PLAIN)).status).toBe(403);
    expect((await turn(BOSS, `agent/${AGENT}`, false)).status).toBe(400);
    expect((await turn(PLAIN, `agent/${AGENT}`, 'yes')).status).toBe(400);
    expect((await turn(PLAIN, `agent/${THEIRS}`, true)).status).toBe(404);
    expect((await call('GET', `members/${seat('Z')}`)).status).toBe(404);
    expect((await call('PUT', `members/${seat('Z')}/agent/${AGENT}`, { on: true })).status).toBe(404);
  });

  test('an agent that leaves the organization takes what was turned off with it', async () => {
    await grant(held.db, TEST_OWNER, { kind: 'agent', id: AGENT }, people.everyone);
    await turn(PLAIN, `agent/${AGENT}`, false);
    await leaveOrganization(held.db, AGENT);
    expect(await held.db.select().from(itemBlocks)).toEqual([]);
  });
});
