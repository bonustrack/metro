import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import { memoryReadsOf, recordMemoryReads } from '@metro-labs/connectors/db/memory-reads';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { moveAgentRows } from '../src/db/servers.ts';
import { moveAgentMemory } from '../src/memory/move.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { openAgents } from './everyone-fixture.ts';
import { ADMIN, AGENT, field, MEMBER, memoryBase, OTHER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

interface Detail {
  note: NoteRow;
  text: string | null;
  versions: { revision: number; deleted: boolean }[];
}

const AS_AGENT: Actor = { kind: 'agent', by: null, agent: AGENT, origin: 'box', token: null, thread: null };

let t: MemoryTest;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  const notes = [{ path: 'MEMORY.md', text: '# Index\n' }, { path: 'people/less.md', text: 'Less likes plain words.' }, { path: 'big.md', size: 5_000_000 }];
  expect((await t.signed('import', { notes })).status).toBe(200);
  const less = (await notes0()).find((row) => row.path === 'people/less.md')?.id ?? '';
  expect((await t.call('PUT', `${memoryBase()}/${less}`, { text: 'Less likes short words.', revision: 1 })).status).toBe(200);
  const index = (await notes0()).find((row) => row.path === 'MEMORY.md')?.id ?? '';
  expect((await t.call('DELETE', `${memoryBase()}/${index}`, { revision: 1 })).status).toBe(200);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

async function notes0(org = TEST_OWNER): Promise<NoteRow[]> {
  return field<NoteRow[]>((await t.call('GET', memoryBase(), undefined, ADMIN, org)).body, 'notes');
}

const reads = (agent: string, owner = TEST_OWNER): ReturnType<typeof memoryReadsOf> => memoryReadsOf(t.held.db, owner, agent, '2026-12-01', '2026-12-31');

const readNotes = async (agent: string): Promise<void> => {
  const at = t.clock.now;
  await recordMemoryReads(t.held.db, [{ owner: TEST_OWNER, agent, note: 'note0000001', day: '2026-12-02', reads: 3, at }, { owner: TEST_OWNER, agent, note: 'note0000002', day: '2026-12-02', reads: 1, at }]);
};

const move = (seal: Buffer | null = t.seal, agent = AGENT): Promise<unknown> =>
  t.held.db.transaction((tx) => moveAgentRows(tx, agent, TEST_OWNER, TEST_STRANGER, (inner, id, from, to) => moveAgentMemory(inner, seal, id, from, to)));

const rawRows = async (): Promise<string> => {
  const queries = ['SELECT * FROM memory_notes ORDER BY id', 'SELECT * FROM memory_revisions ORDER BY note, revision', 'SELECT * FROM memory_imports', "SELECT owner FROM agents WHERE id = 'agent000001'", 'SELECT agent FROM agent_keys ORDER BY agent', 'SELECT * FROM memory_reads ORDER BY agent, note, day'];
  const parts = await Promise.all(queries.map((query) => t.held.client.query(query)));
  return JSON.stringify(parts.map((part) => part.rows));
};

describe('an agent moved to another organization', () => {
  test('keeps its notes, versions, import answer and read counts, sealed again for the new organization', async () => {
    await readNotes(AGENT);
    await readNotes(OTHER_AGENT);
    const before = await notes0();
    await move();
    expect((await t.call('GET', memoryBase(), undefined, ADMIN, TEST_OWNER)).status).toBe(404);
    expect((await t.call('GET', memoryBase(), undefined, MEMBER, TEST_STRANGER)).status).toBe(404);
    await openAgents(t.held.db);
    const list = await t.call('GET', memoryBase(), undefined, MEMBER, TEST_STRANGER);
    expect(field<boolean>(list.body, 'moved')).toBe(true);
    expect(field<NoteRow[]>(list.body, 'notes')).toEqual(before);
    expect((await reads(AGENT, TEST_STRANGER)).map((row) => [row.note, row.reads])).toEqual([['note0000001', 3], ['note0000002', 1]]);
    expect(await reads(AGENT)).toEqual([]);
    expect(await reads(OTHER_AGENT)).toHaveLength(2);
    expect(field<{ path: string }[]>(list.body, 'notMoved').map((row) => row.path)).toEqual(['big.md']);
    const less = before.find((row) => row.path === 'people/less.md')?.id ?? '';
    const detail = (await t.call('GET', `${memoryBase()}/${less}`, undefined, MEMBER, TEST_STRANGER)).body as unknown as Detail;
    expect(detail.text).toBe('Less likes short words.');
    expect(detail.versions.map((row) => row.revision)).toEqual([2, 1]);
    expect(field<string>((await t.call('GET', `${memoryBase()}/${less}/versions/1`, undefined, MEMBER, TEST_STRANGER)).body, 'text')).toBe('Less likes plain words.');
    const index = before.find((row) => row.path === 'MEMORY.md')?.id ?? '';
    expect(field<NoteRow>((await t.call('POST', `${memoryBase()}/${index}/restore`, { revision: 1 }, ADMIN, TEST_STRANGER)).body, 'note')).toMatchObject({ path: 'MEMORY.md', deleted: false, revision: 3 });

    const key = await t.enroll(AGENT, TEST_STRANGER);
    expect((await t.signed('import', { notes: [] }, key)).body).toMatchObject({ imported: 2, refused: [{ path: 'big.md' }] });
    expect(await writing(t.deps, TEST_STRANGER, agentSpace(AGENT), AS_AGENT, (w) => putNote(w, 'people/less.md', Buffer.from('Less likes clear words.', 'utf8'), { revision: 2 }))).toBe(less);
    expect(field<string>((await t.call('GET', `${memoryBase()}/${less}`, undefined, MEMBER, TEST_STRANGER)).body, 'text')).toBe('Less likes clear words.');

    const dump = await rawRows();
    for (const clear of ['people', 'less.md', 'MEMORY', 'Less likes', 'Index', 'big.md']) expect(dump).not.toContain(clear);
  });

  test('a row that does not open rolls the whole move back, read counts included', async () => {
    await readNotes(AGENT);
    const [first, second] = (await t.held.client.query<{ id: string; path: string }>('SELECT id, path FROM memory_notes ORDER BY id')).rows;
    await t.held.client.query('UPDATE memory_notes SET path = $1 WHERE id = $2', [first?.path, second?.id]);
    const before = await rawRows();
    await expect(move()).rejects.toThrow('could not be opened for the move, so nothing moved');
    expect(await rawRows()).toBe(before);
    expect(JSON.parse(before)[3]).toEqual([{ owner: TEST_OWNER }]);
    expect((await t.call('GET', `${memoryBase()}/${first?.id ?? ''}`, undefined, ADMIN, TEST_OWNER)).status).toBe(200);
  });

  test('without the key the move is refused with 503 and nothing changes; an agent with no memory still moves', async () => {
    const before = await rawRows();
    const refused = await move(null).catch((err: unknown) => err);
    expect(refused).toMatchObject({ status: 503, message: 'Agent memory is not set up on this server: METRO_CONNECTORS_KEY is unset.' });
    expect(await rawRows()).toBe(before);
    expect(await move(null, OTHER_AGENT)).toHaveLength(1);
  });

  test('an agent with read counts and no note left moves them without the key', async () => {
    await readNotes(OTHER_AGENT);
    expect(await move(null, OTHER_AGENT)).toHaveLength(1);
    expect(await reads(OTHER_AGENT)).toEqual([]);
    expect(await reads(OTHER_AGENT, TEST_STRANGER)).toHaveLength(2);
  });
});
