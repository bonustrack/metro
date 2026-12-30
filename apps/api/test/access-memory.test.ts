import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { recordMemoryReads } from '@metro-labs/connectors/db/memory-reads';
import { asUser, BOSS, DIRECT, expectedFor, grant, PLAIN, SALES, seedPeople, shareFour, sortedIds, type People, type Shared } from './access-fixture.ts';
import { ownCollections, openAgents } from './everyone-fixture.ts';
import { TEST_OWNER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { AGENT, field, memoryBase, OTHER_AGENT, startMemory, type MemoryTest } from './agent-memory-fixture.ts';

const REMOTE = 'remote00001';
const EVERYBODY = [BOSS, PLAIN, SALES, DIRECT];
const BASE = '/api/memory/stores';

let t: MemoryTest;
let ids: Shared;
let people: People;
const notes: Record<string, string> = {};

const get = async (path: string, user: string): Promise<Response> => fetch(`${t.base()}${path}`, { headers: { authorization: await asUser(user, TEST_OWNER) } });

const json = async <T>(path: string, user: string): Promise<T> => {
  const res = await get(path, user);
  expect([user, path, res.status]).toEqual([user, path, 200]);
  return (await res.json()) as T;
};

async function collection(name: string): Promise<string> {
  const id = field<{ id: string }>((await t.call('POST', BASE, { name })).body, 'store').id;
  notes[id] = field<{ id: string }>((await t.call('POST', `${BASE}/${id}/notes`, { path: 'a.md', text: `${name} note` })).body, 'note').id;
  return id;
}

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  t.shared.all = false;
  people = await seedPeople(t.held.db, TEST_OWNER);
  await addRemoteAgent(t.held.db, REMOTE, TEST_OWNER);
  await ownCollections(t.held.db, TEST_OWNER, t.clock.now);
  ids = { open: await collection('open'), role: await collection('role'), own: await collection('direct'), hidden: await collection('hidden') };
  notes[REMOTE] = field<{ id: string }>((await t.call('POST', memoryBase(REMOTE), { path: 'people/less.md', text: 'Less likes plain words.' })).body, 'note').id;
  await shareFour(t.held.db, TEST_OWNER, people, 'memory', ids);
  await openAgents(t.held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

describe('memory collections a member is allowed', () => {
  test("the list holds the allowed collections only, and an admin every collection, the agents' own included", async () => {
    for (const user of EVERYBODY) {
      const listed = await json<{ stores: { id: string }[] }>(BASE, user);
      expect([user, sortedIds(listed.stores)]).toEqual([user, user === BOSS ? [...expectedFor(user, ids), AGENT, OTHER_AGENT, REMOTE].sort() : expectedFor(user, ids)]);
    }
  });

  test('the notes, one note and its versions of a collection not allowed answer 404', async () => {
    for (const user of EVERYBODY) {
      for (const id of Object.values(ids)) {
        const shown = expectedFor(user, ids).includes(id) ? 200 : 404;
        for (const path of [`${BASE}/${id}/notes`, `${BASE}/${id}/notes/${notes[id] ?? ''}`, `${BASE}/${id}/notes/${notes[id] ?? ''}/versions/1`]) {
          expect([user, path, (await get(path, user)).status]).toEqual([user, path, shown]);
        }
      }
    }
  });

  test("an agent's own memory shows only with a grant on its own collection", async () => {
    const paths = [memoryBase(REMOTE), `${memoryBase(REMOTE)}/${notes[REMOTE] ?? ''}`, `${memoryBase(REMOTE)}/${notes[REMOTE] ?? ''}/versions/1`, `${memoryBase(REMOTE)}/usage`];
    const statuses = async (user: string): Promise<number[]> => Promise.all(paths.map(async (path) => (await get(path, user)).status));
    expect(await statuses(BOSS)).toEqual([200, 200, 200, 200]);
    expect(await statuses(SALES)).toEqual([404, 404, 404, 404]);
    await grant(t.held.db, TEST_OWNER, { kind: 'memory', id: REMOTE }, people.sales);
    expect(await statuses(SALES)).toEqual([200, 200, 200, 200]);
    expect(await statuses(PLAIN)).toEqual([404, 404, 404, 404]);
    expect(await (await get(memoryBase(REMOTE), PLAIN)).json()).toEqual(await (await get(`${BASE}/storeabsent/notes`, PLAIN)).json());
  });

  test('the organization usage counts, lists and ranks only allowed collections', async () => {
    await recordMemoryReads(t.held.db, [{ owner: TEST_OWNER, agent: REMOTE, note: notes[REMOTE] ?? '', day: '2026-12-02', reads: 4, at: t.clock.now }]);
    interface Usage { notes: number; reads: number; writes: number; agents: { id: string }[]; mostRead: { note: string }[] }
    const plain = await json<Usage>('/api/memory/usage', PLAIN);
    expect(plain).toMatchObject({ notes: 1, reads: 0, writes: 1, agents: [], mostRead: [] });
    expect((await json<Usage>('/api/memory/usage', DIRECT)).notes).toBe(2);
    await grant(t.held.db, TEST_OWNER, { kind: 'memory', id: REMOTE }, people.everyone);
    const shared = await json<Usage>('/api/memory/usage', PLAIN);
    expect(shared).toMatchObject({ notes: 2, reads: 4, writes: 2, agents: [{ id: REMOTE }], mostRead: [{ note: notes[REMOTE] }] });
    const boss = await json<Usage>('/api/memory/usage', BOSS);
    expect(boss).toMatchObject({ notes: 5, reads: 4, writes: 5 });
    expect(sortedIds(boss.agents)).toEqual([AGENT, OTHER_AGENT, REMOTE].sort());
  });
});
