import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import { ensureOwnCollection } from '@metro-labs/connectors/db/memory-stores';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { moveAgentRows } from '../src/db/servers.ts';
import { moveAgentMemory } from '../src/memory/move.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, memoryBase, OTHER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';
import { everyoneRole } from './everyone-fixture.ts';

const BASE = '/api/memory/stores';
const OWN = `${BASE}/${AGENT}`;
const OWN_NOTES = `${OWN}/notes`;

interface StoreView {
  id: string;
  name: string;
  slug: string;
  notes: number;
  ownAgent: string | null;
  agents: { agent: string; policy: Record<string, unknown>; own: boolean }[];
}

interface Detail {
  note: NoteRow;
  text: string | null;
  versions: { revision: number; kind: string; agent: string | null; agentName: string | null }[];
}

let t: MemoryTest;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

const listOf = async (org = TEST_OWNER, who = MEMBER): Promise<StoreView[]> => field<StoreView[]>((await t.call('GET', BASE, undefined, who, org)).body, 'stores');

const storeIn = async (id: string, org = TEST_OWNER, who = MEMBER): Promise<StoreView | undefined> => (await listOf(org, who)).find((store) => store.id === id);

const pathsAt = async (path: string, org = TEST_OWNER): Promise<string[]> => field<NoteRow[]>((await t.call('GET', path, undefined, MEMBER, org)).body, 'notes').map((row) => row.path);

const imported = async (): Promise<void> => {
  expect((await t.signed('import', { notes: [{ path: 'MEMORY.md', text: '# Tony\n' }, { path: 'people/less.md', text: 'Less likes plain words.' }] })).status).toBe(200);
};

const idAt = async (path: string): Promise<string> => field<NoteRow[]>((await t.call('GET', memoryBase())).body, 'notes').find((row) => row.path === path)?.id ?? '';

describe("an agent's own collection", () => {
  test('is listed with its agent, made when it is missing, named after the agent and given to it for good', async () => {
    const listed = await listOf(TEST_OWNER, ADMIN);
    expect(listed.map((store) => [store.id, store.name, store.slug, store.ownAgent])).toEqual([
      [AGENT, "agent000001's memory", 'agent000001', AGENT],
      [OTHER_AGENT, "agent000002's memory", 'agent000002', OTHER_AGENT],
    ]);
    expect(listed[0]?.agents).toEqual([{ agent: AGENT, name: 'agent000001.tail0000.ts.net', kind: 'box', policy: {}, own: true }]);
    await t.held.db.execute(sql`UPDATE agents SET name = 'Tony' WHERE id = ${OTHER_AGENT}`);
    await ensureOwnCollection(t.held.db, TEST_OWNER, OTHER_AGENT, t.clock.now);
    expect((await storeIn(OTHER_AGENT))?.name).toBe("agent000002's memory");
  });

  test('cannot be taken from its agent, changed for it or deleted while the agent exists; it can be renamed and given to others', async () => {
    await listOf();
    const own = "This is the agent's own memory: it always keeps it, with full access.";
    expect(await t.call('PUT', `${OWN}/agents/${AGENT}`, { policy: { write: 'deny' } })).toEqual({ status: 409, body: { error: own } });
    expect(await t.call('DELETE', `${OWN}/agents/${AGENT}`)).toEqual({ status: 409, body: { error: own } });
    expect((await t.call('DELETE', OWN)).status).toBe(409);
    expect((await t.call('PATCH', OWN, { name: 'Tony' })).status).toBe(200);
    const given = await t.call('PUT', `${OWN}/agents/${OTHER_AGENT}`, { policy: { write: 'deny' } });
    expect(field<StoreView>(given.body, 'store').agents.map((row) => [row.agent, row.own, row.policy])).toEqual([
      [AGENT, true, {}],
      [OTHER_AGENT, false, { write: 'deny' }],
    ]);
    expect((await t.call('PUT', `${OWN}/agents/${OTHER_AGENT}`, {}, MEMBER)).status).toBe(403);
  });

  test('reads and writes the same through the collection routes and the agent routes', async () => {
    await listOf();
    expect((await t.call('POST', OWN_NOTES, { path: 'a.md', text: 'x' })).status).toBe(409);
    expect((await t.call('POST', memoryBase(), { path: 'a.md', text: 'x' })).status).toBe(409);
    await imported();
    const viaAgent = (await t.call('GET', memoryBase(), undefined, MEMBER)).body;
    const viaStore = (await t.call('GET', OWN_NOTES, undefined, MEMBER)).body;
    expect(viaStore).toEqual({ notes: field<NoteRow[]>(viaAgent, 'notes'), usage: field<unknown>(viaAgent, 'usage') });

    expect((await t.call('POST', OWN_NOTES, { path: 'people/eva.md', text: 'Eva' }, MEMBER)).status).toBe(403);
    const made = field<NoteRow>((await t.call('POST', OWN_NOTES, { path: 'people/eva.md', text: 'Eva' })).body, 'note');
    expect(await pathsAt(memoryBase())).toEqual(['MEMORY.md', 'people/eva.md', 'people/less.md']);
    expect((await t.call('PUT', `${memoryBase()}/${made.id}`, { text: 'Eva writes tests.', revision: 1 })).status).toBe(200);
    expect(field<string>((await t.call('GET', `${OWN_NOTES}/${made.id}`, undefined, MEMBER)).body, 'text')).toBe('Eva writes tests.');
    expect((await t.call('POST', `${OWN_NOTES}/${made.id}/restore`, { revision: 1 })).status).toBe(200);
    expect(field<string>((await t.call('GET', `${memoryBase()}/${made.id}/versions/3`)).body, 'text')).toBe('Eva');
    expect(field<NoteRow>((await t.call('POST', `${OWN_NOTES}/${made.id}/move`, { path: 'people/eva-k.md' })).body, 'note').path).toBe('people/eva-k.md');
    expect(field<NoteRow>((await t.call('DELETE', `${memoryBase()}/${made.id}`, { revision: 4 })).body, 'note').deleted).toBe(true);
    expect(field<string | null>((await t.call('GET', `${OWN_NOTES}/${made.id}/versions/2`)).body, 'text')).toBe('Eva writes tests.');
    const fromStore = (await t.call('GET', `${OWN_NOTES}/${made.id}`)).body as unknown as Detail;
    const fromAgent = (await t.call('GET', `${memoryBase()}/${made.id}`)).body as unknown as Detail;
    expect(fromStore).toEqual(fromAgent);
    expect(fromStore.versions.map((v) => [v.revision, v.kind])).toEqual([[5, 'person'], [4, 'person'], [3, 'person'], [2, 'person'], [1, 'person']]);
    expect((await storeIn(AGENT))?.notes).toBe(2);
  });

  test("names the agent as the writer of a version that recorded no agent, on both routes", async () => {
    await imported();
    const less = await idAt('people/less.md');
    const older: Actor = { kind: 'agent', by: null, agent: null, origin: 'box', token: null, thread: null };
    await writing(t.deps, TEST_OWNER, agentSpace(AGENT), older, (w) => putNote(w, 'people/less.md', Buffer.from('Less likes short words.', 'utf8'), { revision: 1 }));
    for (const path of [`${OWN_NOTES}/${less}`, `${memoryBase()}/${less}`]) {
      const detail = (await t.call('GET', path)).body as unknown as Detail;
      expect(detail.versions.map((v) => [v.revision, v.agent])).toEqual([[2, AGENT], [1, AGENT]]);
    }
  });

  test('stays when its agent is deleted, with no agent, until an admin deletes it', async () => {
    await imported();
    await listOf();
    await t.call('PUT', `${OWN}/agents/${OTHER_AGENT}`, {});
    await t.held.db.execute(sql`DELETE FROM agents WHERE id = ${AGENT}`);
    const kept = await storeIn(AGENT);
    expect(kept).toMatchObject({ ownAgent: null, notes: 2 });
    expect(kept?.agents.map((row) => [row.agent, row.own])).toEqual([[OTHER_AGENT, false]]);
    expect(await pathsAt(OWN_NOTES)).toEqual(['MEMORY.md', 'people/less.md']);
    expect((await t.call('DELETE', OWN)).status).toBe(200);
    expect((await t.held.client.query('SELECT 1 FROM memory_notes WHERE store = $1', [AGENT])).rows).toEqual([]);
  });

  test('moves with its agent to another organization, leaves the agents of the old one, and leaves the collections given to the agent', async () => {
    await imported();
    await listOf();
    await t.call('PUT', `${OWN}/agents/${OTHER_AGENT}`, {});
    const handbook = field<StoreView>((await t.call('POST', BASE, { name: 'Handbook' })).body, 'store');
    await t.call('PUT', `${BASE}/${handbook.id}/agents/${AGENT}`, {});
    expect((await t.call('POST', BASE, { name: 'agent000001' }, ADMIN, TEST_STRANGER)).status).toBe(200);
    await t.held.client.query("INSERT INTO item_grants (id, owner, store, role, policy, created_at) VALUES ('grant000001', $1, $2, $3, '{}', 1) ON CONFLICT DO NOTHING", [TEST_OWNER, AGENT, await everyoneRole(t.held.db, TEST_OWNER)]);
    await t.held.db.transaction((tx) => moveAgentRows(tx, AGENT, TEST_OWNER, TEST_STRANGER, (inner, id, from, to) => moveAgentMemory(inner, t.seal, id, from, to)));
    expect((await t.held.client.query('SELECT 1 FROM item_grants WHERE store = $1', [AGENT])).rows).toEqual([]);

    expect(await storeIn(AGENT)).toBeUndefined();
    expect((await storeIn(handbook.id))?.agents).toEqual([]);
    expect((await storeIn(OTHER_AGENT))?.agents.map((row) => row.agent)).toEqual([OTHER_AGENT]);
    const moved = await storeIn(AGENT, TEST_STRANGER, ADMIN);
    expect(moved).toMatchObject({ ownAgent: AGENT, slug: 'agent000001-2', notes: 2 });
    expect(moved?.agents.map((row) => [row.agent, row.own])).toEqual([[AGENT, true]]);
    t.shared.all = false;
    expect((await t.call('GET', OWN_NOTES, undefined, MEMBER, TEST_STRANGER)).status).toBe(404);
    expect(field<NoteRow[]>((await t.call('GET', OWN_NOTES, undefined, ADMIN, TEST_STRANGER)).body, 'notes').map((row) => row.path)).toEqual(['MEMORY.md', 'people/less.md']);
    const less = field<NoteRow[]>((await t.call('GET', OWN_NOTES, undefined, ADMIN, TEST_STRANGER)).body, 'notes').find((row) => row.path === 'people/less.md')?.id ?? '';
    expect(field<string>((await t.call('GET', `${OWN_NOTES}/${less}`, undefined, ADMIN, TEST_STRANGER)).body, 'text')).toBe('Less likes plain words.');
  });
});
