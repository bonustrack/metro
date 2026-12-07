import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { syncMemory } from '../src/memory/sync.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, memoryBase, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

const REMOTE = 'remote00001';
const KEY_ACTOR: Actor = { kind: 'agent', by: null, agent: REMOTE, origin: 'key', token: 'tok00000001', thread: 'worker' };

interface Writer {
  revision: number;
  kind: string;
  created_by: string | null;
  origin: string | null;
  token: string | null;
  thread: string | null;
}

let t: MemoryTest;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  await addRemoteAgent(t.held.db, REMOTE, TEST_OWNER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

const writers = async (note: string): Promise<Writer[]> =>
  (await t.held.client.query<Writer>('SELECT revision, kind, created_by, origin, token, thread FROM memory_revisions WHERE note = $1 ORDER BY revision', [note])).rows;

const idOf = async (path: string, agent = AGENT): Promise<string> => field<NoteRow[]>((await t.call('GET', memoryBase(agent))).body, 'notes').find((row) => row.path === path)?.id ?? '';

describe('an agent without a server', () => {
  test('has its memory set up from the start: the list, the page writes and the sync', async () => {
    const empty = await t.call('GET', memoryBase(REMOTE), undefined, MEMBER);
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ moved: true, notes: [], notMoved: [] });
    expect((await t.call('POST', memoryBase(REMOTE), { path: 'people/less.md', text: 'Less likes plain words.' })).status).toBe(200);
    const list = await t.call('GET', memoryBase(REMOTE), undefined, MEMBER);
    expect(field<NoteRow[]>(list.body, 'notes').map((row) => [row.path, row.revision, row.updatedKind, row.updatedBy])).toEqual([['people/less.md', 1, 'person', ADMIN]]);
    expect(field<{ notes: number }>(list.body, 'usage').notes).toBe(1);
    expect(await syncMemory(t.deps, TEST_OWNER, REMOTE, { have: 0 })).toMatchObject({ moved: true, more: false, notes: [{ path: 'people/less.md', text: 'Less likes plain words.' }] });
    expect((await t.call('GET', memoryBase(REMOTE), undefined, ADMIN, TEST_STRANGER)).status).toBe(404);
  });

  test('takes a write through the shared write core, which records an access key as its writer', async () => {
    const id = await writing(t.deps, TEST_OWNER, agentSpace(REMOTE), KEY_ACTOR, (w) => putNote(w, 'a.md', Buffer.from('A', 'utf8'), 'new'));
    expect(await writers(id)).toEqual([{ revision: 1, kind: 'agent', created_by: null, origin: 'key', token: 'tok00000001', thread: 'worker' }]);
    const read = await t.call('GET', `${memoryBase(REMOTE)}/${id}`, undefined, MEMBER);
    expect(field<Record<string, unknown>[]>(read.body, 'versions')).toEqual([{ revision: 1, size: 1, createdAt: t.clock.now, createdBy: null, kind: 'agent', deleted: false, origin: 'key', thread: 'worker', keyLabel: null, agent: REMOTE, agentName: 'Remote' }]);
    await expect(writing(t.deps, TEST_STRANGER, agentSpace(REMOTE), KEY_ACTOR, (w) => putNote(w, 'b.md', Buffer.from('B', 'utf8'), 'new'))).rejects.toThrow('still on its server');
  });
});

describe('an agent with a server', () => {
  test('stays not set up until its box imported, as before', async () => {
    const list = await t.call('GET', memoryBase(), undefined, MEMBER);
    expect(list.body).toEqual({ moved: false, notes: [], usage: { notes: 0, notesLimit: 5000, bytes: 0, bytesLimit: 24 * 1024 * 1024, history: 0, historyLimit: 24 * 1024 * 1024 }, notMoved: [] });
    expect((await t.call('POST', memoryBase(), { path: 'a.md', text: 'x' })).status).toBe(409);
    expect((await t.signed('write', { path: 'a.md', text: 'x' })).status).toBe(409);
    expect(await syncMemory(t.deps, TEST_OWNER, AGENT, { have: 0 })).toMatchObject({ moved: false, notes: [] });
    await expect(writing(t.deps, TEST_OWNER, agentSpace(AGENT), KEY_ACTOR, (w) => putNote(w, 'a.md', Buffer.from('A', 'utf8'), 'new'))).rejects.toThrow('still on its server');
  });

  test('records its box as the writer of what it imports and writes, and nothing for a person', async () => {
    expect((await t.signed('import', { notes: [{ path: 'a.md', text: 'one' }] })).status).toBe(200);
    expect((await t.signed('write', { path: 'a.md', text: 'two', revision: 1 })).status).toBe(200);
    expect((await t.signed('edit', { path: 'a.md', old: 'two', new: 'three', kind: 'routine' })).status).toBe(200);
    const id = await idOf('a.md');
    expect((await t.call('PUT', `${memoryBase()}/${id}`, { text: 'four', revision: 3 })).status).toBe(200);
    expect(await writers(id)).toEqual([
      { revision: 1, kind: 'import', created_by: null, origin: 'box', token: null, thread: null },
      { revision: 2, kind: 'agent', created_by: null, origin: 'box', token: null, thread: null },
      { revision: 3, kind: 'routine', created_by: null, origin: 'box', token: null, thread: null },
      { revision: 4, kind: 'person', created_by: ADMIN, origin: null, token: null, thread: null },
    ]);
  });

  test('the database refuses a writer that does not add up', async () => {
    expect((await t.signed('import', { notes: [{ path: 'a.md', text: 'one' }] })).status).toBe(200);
    const id = await idOf('a.md');
    let revision = 10;
    const insert = async (kind: string, by: string | null, origin: string | null, token: string | null, thread: string | null): Promise<boolean> => {
      revision += 1;
      const query = 'INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, created_by, kind, origin, token, thread) VALUES ($1, $2, $3, 1, $4, 1, $5, $6, $7, $8, $9)';
      return t.held.client.query(query, [id, revision, 'v1.x', 'x', by, kind, origin, token, thread]).then(() => true, () => false);
    };
    expect(await insert('agent', null, 'box', null, null)).toBe(true);
    expect(await insert('agent', null, 'box', null, 'worker')).toBe(true);
    expect(await insert('routine', null, 'box', null, 'main')).toBe(true);
    expect(await insert('agent', null, 'key', 'tok00000001', 'chat')).toBe(true);
    expect(await insert('person', ADMIN, null, null, null)).toBe(true);
    expect(await insert('import', null, null, null, null)).toBe(true);
    expect(await insert('agent', null, 'key', null, null)).toBe(false);
    expect(await insert('agent', null, 'box', 'tok00000001', null)).toBe(false);
    expect(await insert('agent', null, null, 'tok00000001', null)).toBe(false);
    expect(await insert('agent', null, null, null, 'main')).toBe(false);
    expect(await insert('person', ADMIN, 'box', null, null)).toBe(false);
    expect(await insert('person', ADMIN, 'key', 'tok00000001', null)).toBe(false);
    expect(await insert('agent', null, 'box', null, 'robot')).toBe(false);
    expect(await insert('agent', null, 'page', null, null)).toBe(false);
  });
});
