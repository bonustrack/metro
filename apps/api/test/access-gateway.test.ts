import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { accessOf } from '../src/roles/access.ts';
import { connectors, skills } from '../src/db/schema.ts';
import { asUser, BOSS, DIRECT, grant, PLAIN, SALES, seedPeople, type People } from './access-fixture.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { provider, startApi, type Api } from './org-models-fixture.ts';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const SENTENCE = 'The gateway is not shared with you. An admin can allow it.';
const READS = ['/api/models', '/api/models/usage', '/api/models/windows', '/api/models/conn0000001/models'];

let held: TestDb;
let api: Api;
let people: People;

const session = (userId: string, role: 'admin' | 'member', organization: string = TEST_OWNER) => ({ userId, sessionId: 'session_01TEST', organization, role, expiresAt: NOW + 60_000 });

const answers = async (user: string): Promise<[number, unknown][]> =>
  Promise.all(READS.map(async (path) => {
    const res = await fetch(`${api.base}${path}`, { headers: { authorization: await asUser(user, TEST_OWNER) } });
    const body = (await res.json()) as { error?: unknown };
    return [res.status, res.status === 403 ? body.error : null];
  }));

const refused: [number, unknown][] = READS.map(() => [403, SENTENCE]);

beforeAll(async () => {
  held = await testDb();
  api = await startApi(() => held.db, () => NOW, provider().fetch);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  people = await seedPeople(held.db, TEST_OWNER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await api.close();
  await held.close();
});

describe('the gateway reads', () => {
  test('a member without the gateway grant gets a 403 with one sentence on every read; an admin reads it with no grant', async () => {
    for (const user of [PLAIN, SALES, DIRECT]) expect(await answers(user)).toEqual(refused);
    expect((await answers(BOSS)).slice(0, 3)).toEqual([[200, null], [200, null], [200, null]]);
  });

  test('the gateway grant opens the reads through a role, directly, or for Everyone', async () => {
    await grant(held.db, TEST_OWNER, { kind: 'gateway' }, people.sales);
    expect((await answers(SALES)).slice(0, 3)).toEqual([[200, null], [200, null], [200, null]]);
    expect(await answers(PLAIN)).toEqual(refused);
    await grant(held.db, TEST_OWNER, { kind: 'gateway' }, people.direct);
    expect((await answers(DIRECT))[0]).toEqual([200, null]);
    expect(await answers(PLAIN)).toEqual(refused);
    await grant(held.db, TEST_OWNER, { kind: 'gateway' }, people.everyone);
    expect((await answers(PLAIN))[0]).toEqual([200, null]);
  });
});

describe('accessOf', () => {
  test('reads every grant of the member in one answer, and nothing of another organization', async () => {
    const at = '2026-12-09T09:00:00.000Z';
    await held.db.insert(connectors).values([
      { id: 'conn0000001', owner: TEST_OWNER, name: 'Open', url: 'https://open.example.com', auth: 'none', createdBy: BOSS, createdAt: at, updatedAt: at },
      { id: 'conn0000002', owner: TEST_OWNER, name: 'Sales', url: 'https://sales.example.com', auth: 'none', createdBy: BOSS, createdAt: at, updatedAt: at },
    ]);
    await held.db.insert(skills).values({ id: 'skill000001', owner: TEST_OWNER, name: 'report', description: '', origin: 'page', revision: 1, createdBy: BOSS, createdAt: NOW, updatedAt: NOW });
    await grant(held.db, TEST_OWNER, { kind: 'connector', id: 'conn0000001' }, people.everyone);
    await grant(held.db, TEST_OWNER, { kind: 'connector', id: 'conn0000002' }, people.sales);
    await grant(held.db, TEST_OWNER, { kind: 'skill', id: 'skill000001' }, people.direct);
    const of = async (user: string, role: 'admin' | 'member' = 'member', organization: string = TEST_OWNER) => {
      const access = await accessOf(held.db, session(user, role, organization));
      return { admin: access.admin, connectors: [...access.connectors].sort(), skills: [...access.skills], gateway: access.gateway };
    };
    expect(await of(PLAIN)).toEqual({ admin: false, connectors: ['conn0000001'], skills: [], gateway: false });
    expect(await of(SALES)).toEqual({ admin: false, connectors: ['conn0000001', 'conn0000002'], skills: [], gateway: false });
    expect(await of(DIRECT)).toEqual({ admin: false, connectors: ['conn0000001'], skills: ['skill000001'], gateway: false });
    expect(await of(BOSS, 'admin')).toEqual({ admin: true, connectors: [], skills: [], gateway: true });
    expect(await of(SALES, 'member', TEST_STRANGER)).toEqual({ admin: false, connectors: [], skills: [], gateway: false });
  });
});
