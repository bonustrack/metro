import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, memoryBase, OTHER_AGENT, STRANGER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

interface Version {
  revision: number;
  size: number;
  createdAt: number;
  createdBy: string | null;
  kind: string;
  deleted: boolean;
  origin: string | null;
  thread: string | null;
  keyLabel: string | null;
}

interface Detail {
  note: NoteRow;
  text: string | null;
  versions: Version[];
}

interface Usage {
  notes: number;
  notesLimit: number;
  bytes: number;
  bytesLimit: number;
  history: number;
  historyLimit: number;
}

let t: MemoryTest;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  expect((await t.signed('import', { notes: [{ path: 'MEMORY.md', text: '# Index\n' }, { path: 'people/less.md', text: 'Less likes plain words.' }] })).status).toBe(200);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

const notes = async (agent = AGENT): Promise<NoteRow[]> => field<NoteRow[]>((await t.call('GET', memoryBase(agent))).body, 'notes');
const idOf = async (path: string): Promise<string> => (await notes()).find((row) => row.path === path)?.id ?? '';
const detail = async (id: string): Promise<Detail> => (await t.call('GET', `${memoryBase()}/${id}`)).body as unknown as Detail;

describe('reading', () => {
  test('any member reads the notes, their text and versions, and the usage', async () => {
    const list = await t.call('GET', memoryBase(), undefined, MEMBER);
    expect(list.status).toBe(200);
    expect(field<boolean>(list.body, 'moved')).toBe(true);
    expect(field<NoteRow[]>(list.body, 'notes').map((row) => [row.path, row.size, row.revision, row.deleted])).toEqual([['MEMORY.md', 8, 1, false], ['people/less.md', 23, 1, false]]);
    expect(field<Usage>(list.body, 'usage')).toEqual({ notes: 2, notesLimit: 5000, bytes: 31, bytesLimit: 24 * 1024 * 1024, history: 0, historyLimit: 24 * 1024 * 1024 });
    const id = await idOf('people/less.md');
    const read = await t.call('GET', `${memoryBase()}/${id}`, undefined, MEMBER);
    expect(field<string>(read.body, 'text')).toBe('Less likes plain words.');
    expect(field<Version[]>(read.body, 'versions')).toEqual([{ revision: 1, size: 23, createdAt: t.clock.now, createdBy: null, kind: 'import', deleted: false, origin: 'box', thread: null, keyLabel: null, agent: AGENT, agentName: 'agent000001.tail0000.ts.net' }]);
    expect(field<string>((await t.call('GET', `${memoryBase()}/${id}/versions/1`, undefined, MEMBER)).body, 'text')).toBe('Less likes plain words.');
    expect((await t.call('GET', `${memoryBase()}/${id}/versions/9`)).status).toBe(404);
  });

  test('an agent that has not moved says so, and nothing outside the organization is ever answered', async () => {
    expect((await t.call('GET', memoryBase(OTHER_AGENT))).body).toMatchObject({ moved: false, notes: [], notMoved: [] });
    const id = await idOf('MEMORY.md');
    expect((await t.call('GET', memoryBase(STRANGER_AGENT))).status).toBe(404);
    expect((await t.call('GET', memoryBase(), undefined, ADMIN, TEST_STRANGER)).status).toBe(404);
    expect((await t.call('GET', `${memoryBase()}/${id}`, undefined, ADMIN, TEST_STRANGER)).status).toBe(404);
    expect((await t.call('GET', `${memoryBase(OTHER_AGENT)}/${id}`)).status).toBe(404);
    expect((await t.call('PUT', `${memoryBase()}/${id}`, { text: 'x', revision: 1 }, ADMIN, TEST_STRANGER)).status).toBe(404);
    expect((await t.call('POST', memoryBase(OTHER_AGENT), { path: 'a.md', text: 'x' })).status).toBe(409);
  });
});

describe('writing', () => {
  test('only admins write; a member gets 403 on every write', async () => {
    const id = await idOf('MEMORY.md');
    const refused = [
      await t.call('POST', memoryBase(), { path: 'a.md', text: 'x' }, MEMBER),
      await t.call('PUT', `${memoryBase()}/${id}`, { text: 'x', revision: 1 }, MEMBER),
      await t.call('DELETE', `${memoryBase()}/${id}`, { revision: 1 }, MEMBER),
      await t.call('POST', `${memoryBase()}/${id}/restore`, { revision: 1 }, MEMBER),
      await t.call('POST', `${memoryBase()}/${id}/move`, { path: 'b.md' }, MEMBER),
    ];
    expect(refused.map((res) => res.status)).toEqual([403, 403, 403, 403, 403]);
    expect(field<string>(refused[0]?.body, 'error')).toBe("Only an admin of the organization can change an agent's memory.");
  });

  test('an edit needs the current revision, records who made it, and the same text makes no new version', async () => {
    const id = await idOf('people/less.md');
    t.clock.now += 1000;
    const saved = await t.call('PUT', `${memoryBase()}/${id}`, { text: 'Less likes short words.', revision: 1 });
    expect(field<NoteRow>(saved.body, 'note')).toMatchObject({ revision: 2, updatedBy: ADMIN, updatedKind: 'person', updatedAt: t.clock.now, size: 23 });
    const stale = await t.call('PUT', `${memoryBase()}/${id}`, { text: 'Other', revision: 1 });
    expect(stale.status).toBe(409);
    expect(field<string>(stale.body, 'error')).toContain('changed since you read it');
    expect(field<NoteRow>((await t.call('PUT', `${memoryBase()}/${id}`, { text: 'Less likes short words.', revision: 2 })).body, 'note').revision).toBe(2);
    expect((await t.call('PUT', `${memoryBase()}/${id}`, { text: 3, revision: 2 })).status).toBe(400);
    expect((await detail(id)).versions.map((row) => [row.revision, row.createdBy, row.kind])).toEqual([[2, ADMIN, 'person'], [1, null, 'import']]);
  });

  test('create, delete, restore and move, each a version, with the path rules of the box', async () => {
    const made = await t.call('POST', memoryBase(), { path: 'projects/metro.md', text: 'Metro notes' });
    const id = field<NoteRow>(made.body, 'note').id;
    expect((await t.call('POST', memoryBase(), { path: 'projects/metro.md', text: 'again' })).status).toBe(409);
    expect((await t.call('POST', memoryBase(), { path: 'a/b/c/d/e/f/deep.md', text: 'x' })).status).toBe(400);
    expect((await t.call('POST', memoryBase(), { path: '.secret.md', text: 'x' })).status).toBe(400);
    expect((await t.call('DELETE', `${memoryBase()}/${id}`, { revision: 2 })).status).toBe(409);
    const gone = field<NoteRow>((await t.call('DELETE', `${memoryBase()}/${id}`, { revision: 1 })).body, 'note');
    expect(gone).toMatchObject({ deleted: true, revision: 2, size: 0 });
    expect((await detail(id)).text).toBeNull();
    expect((await t.call('POST', `${memoryBase()}/${id}/restore`, { revision: 2 })).status).toBe(400);
    expect(field<NoteRow>((await t.call('POST', `${memoryBase()}/${id}/restore`, { revision: 1 })).body, 'note')).toMatchObject({ deleted: false, revision: 3, size: 11 });
    expect((await t.call('POST', `${memoryBase()}/${id}/move`, { path: 'MEMORY.md' })).status).toBe(409);
    expect((await t.call('POST', `${memoryBase()}/${id}/move`, { path: 'archive/metro.md', revision: 1 })).status).toBe(409);
    const moved = field<NoteRow>((await t.call('POST', `${memoryBase()}/${id}/move`, { path: 'archive/metro.md', revision: 3 })).body, 'note');
    expect(moved).toMatchObject({ id, path: 'archive/metro.md', revision: 4 });
    expect((await detail(id)).versions.map((row) => [row.revision, row.deleted])).toEqual([[4, false], [3, false], [2, true], [1, false]]);
    expect((await notes()).map((row) => row.path)).toEqual(['MEMORY.md', 'archive/metro.md', 'people/less.md']);
  });

  test('the limits: 1 MiB a note, 24 MiB and 5,000 notes an agent, all refused with 413', async () => {
    t.deps.limits = { noteBytes: 30, agentBytes: 50, agentNotes: 3 };
    expect((await t.call('POST', memoryBase(), { path: 'big.md', text: 'x'.repeat(31) })).status).toBe(413);
    expect((await t.call('POST', memoryBase(), { path: 'fits.md', text: 'x'.repeat(19) })).status).toBe(200);
    const full = await t.call('POST', memoryBase(), { path: 'one-more.md', text: 'x' });
    expect(full.status).toBe(413);
    expect(field<string>(full.body, 'error')).toContain('3 notes at most');
    const id = await idOf('people/less.md');
    const over = await t.call('PUT', `${memoryBase()}/${id}`, { text: 'x'.repeat(24), revision: 1 });
    expect(over.status).toBe(413);
    expect(field<string>(over.body, 'error')).toContain('more than 50 bytes');
    expect((await t.call('PUT', `${memoryBase()}/${id}`, { text: 'x'.repeat(23), revision: 1 })).status).toBe(200);
  });
});

describe('history', () => {
  test('old versions keep their own budget: the ones replaced longest ago go first, never a current one', async () => {
    t.deps.limits = { historyBytes: 25 };
    const id = await idOf('people/less.md');
    const index = await idOf('MEMORY.md');
    for (const [at, text] of ['ten bytes!', 'ten more!!', 'and again!'].entries()) {
      t.clock.now += 1000;
      expect((await t.call('PUT', `${memoryBase()}/${id}`, { text, revision: at + 1 })).status).toBe(200);
    }
    const versions = (await detail(id)).versions;
    expect(versions.map((row) => row.revision)).toEqual([4, 3, 2]);
    t.clock.now += 1000;
    expect((await t.call('DELETE', `${memoryBase()}/${index}`, { revision: 1 })).status).toBe(200);
    expect((await detail(id)).versions.map((row) => row.revision)).toEqual([4, 3]);
    expect((await detail(index)).versions.map((row) => row.revision)).toEqual([2, 1]);
    const usage = field<Usage>((await t.call('GET', memoryBase())).body, 'usage');
    expect(usage.history).toBe(18);
    t.deps.limits = { historyBytes: 0 };
    t.clock.now += 1000;
    expect((await t.call('PUT', `${memoryBase()}/${id}`, { text: 'last', revision: 4 })).status).toBe(200);
    expect((await detail(id)).versions.map((row) => row.revision)).toEqual([5]);
    expect((await notes()).map((row) => row.path)).toEqual(['people/less.md']);
  });
});

describe('sealing', () => {
  test('no path or text is kept in the clear, and the path hash differs per agent', async () => {
    const other = await t.enroll(OTHER_AGENT);
    expect((await t.signed('import', { notes: [{ path: 'people/less.md', text: 'Less likes plain words.' }] }, other)).status).toBe(200);
    const dump = JSON.stringify((await t.held.client.query('SELECT * FROM memory_notes')).rows) + JSON.stringify((await t.held.client.query('SELECT * FROM memory_revisions')).rows) + JSON.stringify((await t.held.client.query('SELECT * FROM memory_imports')).rows);
    for (const clear of ['people', 'less.md', 'MEMORY', 'Less likes', 'Index']) expect(dump).not.toContain(clear);
    const hashes = (await t.held.client.query<{ path_hash: string }>("SELECT path_hash FROM memory_notes ORDER BY agent")).rows.map((row) => row.path_hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    t.deps.seal = () => null;
    expect((await t.call('GET', memoryBase())).status).toBe(503);
  });
});

test('the owner of a page route is the signing organization, never the body', async () => {
  const id = await idOf('MEMORY.md');
  const res = await t.call('PUT', `${memoryBase()}/${id}`, { text: 'x', revision: 1, owner: TEST_STRANGER, agent: STRANGER_AGENT });
  expect(res.status).toBe(200);
  expect((await notes()).find((row) => row.id === id)?.revision).toBe(2);
  expect(TEST_OWNER).not.toBe(TEST_STRANGER);
});
