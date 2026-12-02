import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { memorySetHash } from '@metro-labs/core/memory-set';
import { leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import { importMemory } from '../src/memory/import.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { AGENT, field, memoryBase, OTHER_AGENT, STRANGER_AGENT, startMemory, type MemoryTest, type NoteRow, type SyncNote } from './agent-memory-fixture.ts';

interface Sync {
  moved: boolean;
  set: string;
  seq: number;
  more: boolean;
  notes: SyncNote[];
}

interface Refusal {
  path: string;
  size: number;
  reason: string;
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

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

async function sync(have: number | null = 0): Promise<Sync> {
  const res = await t.signed('sync', { have });
  expect(res.status).toBe(200);
  return res.body as unknown as Sync;
}

async function moved(notes: { path: string; text: string }[] = []): Promise<void> {
  expect((await t.signed('import', { notes })).status).toBe(200);
}

const note = (res: { body: Record<string, unknown> }): SyncNote => field<SyncNote>(res.body, 'note');

describe('the one-time import', () => {
  test('moves every note once, refuses the ones over the limits and lists them, and answers the same again', async () => {
    t.deps.limits = { noteBytes: 10, agentBytes: 15, agentNotes: 3 };
    const notes = [
      { path: 'b.md', text: '1234567890' },
      { path: 'MEMORY.md', text: '# Index' },
      { path: 'big.md', text: '12345678901' },
      { path: 'a/c.md', text: 'abcdef' },
      { path: 'd.md', text: 'x' },
      { path: 'e.md', text: 'y' },
      { path: '../evil.md', text: 'x' },
      { path: 'huge.md', size: 5_000_000 },
      { path: 'a/c.md', text: 'again' },
    ];
    const first = await t.signed('import', { notes });
    expect(first.status).toBe(200);
    expect(field<number>(first.body, 'imported')).toBe(3);
    const refused = field<Refusal[]>(first.body, 'refused');
    expect(refused.map((row) => row.path)).toEqual(['../evil.md', 'a/c.md', 'b.md', 'big.md', 'e.md', 'huge.md']);
    expect(refused.find((row) => row.path === 'big.md')?.reason).toBe('This note is over 10 bytes.');
    expect(refused.find((row) => row.path === 'huge.md')?.size).toBe(5_000_000);
    expect(refused.find((row) => row.path === 'b.md')?.reason).toContain('would take more than');
    expect(refused.find((row) => row.path === 'e.md')?.reason).toBe('The agent would have more than 3 notes.');
    expect(refused.find((row) => row.path === 'a/c.md')?.reason).toBe('This path is listed twice.');

    const again = await t.signed('import', { notes: [{ path: 'other.md', text: 'new' }] });
    expect(again.body).toEqual(first.body);
    const set = await sync();
    expect(set.moved).toBe(true);
    expect(set.notes.map((row) => row.path)).toEqual(['MEMORY.md', 'a/c.md', 'd.md']);
    expect(set.notes.every((row) => row.revision === 1 && !row.deleted)).toBe(true);
    const list = await t.call('GET', memoryBase());
    expect(field<boolean>(list.body, 'moved')).toBe(true);
    expect(field<NoteRow[]>(list.body, 'notes').map((row) => [row.path, row.updatedKind, row.updatedBy])).toEqual([['MEMORY.md', 'import', null], ['a/c.md', 'import', null], ['d.md', 'import', null]]);
    expect(field<Refusal[]>(list.body, 'notMoved')).toEqual(refused);
  });

  test('refuses a malformed body, and an agent without a server', async () => {
    expect((await t.signed('import', { notes: 'x' })).status).toBe(400);
    expect((await t.signed('import', { notes: [{ text: 'no path' }] })).status).toBe(400);
    expect((await t.signed('import', { notes: [{ path: 'a.md', text: 3 }] })).status).toBe(400);
    expect(field<boolean>((await t.call('GET', memoryBase())).body, 'moved')).toBe(false);
    await addRemoteAgent(t.held.db, 'remote00001', TEST_OWNER);
    await expect(importMemory(t.deps, TEST_OWNER, 'remote00001', { notes: [] })).rejects.toThrow('has no server');
  });
});

describe('agent writes', () => {
  test('are refused until the memory moved', async () => {
    const res = await t.signed('write', { path: 'a.md', text: 'x' });
    expect(res.status).toBe(409);
    expect(field<string>(res.body, 'error')).toContain('still on its server');
    expect((await sync()).moved).toBe(false);
  });

  test('write a new note, then only on the current revision, and every answer carries the new revision', async () => {
    await moved();
    const made = await t.signed('write', { path: 'people/less.md', text: 'Less likes plain words.' });
    expect(made.status).toBe(200);
    expect(note(made)).toMatchObject({ path: 'people/less.md', revision: 1, deleted: false, text: 'Less likes plain words.', sha256: sha('Less likes plain words.') });
    expect((await t.signed('write', { path: 'people/less.md', text: 'again' })).status).toBe(409);
    expect((await t.signed('write', { path: 'people/less.md', text: 'v2', revision: 2 })).status).toBe(409);
    const second = await t.signed('write', { path: 'people/less.md', text: 'v2', revision: 1, kind: 'routine' });
    expect(note(second)).toMatchObject({ id: note(made).id, revision: 2, text: 'v2' });
    expect((await t.signed('write', { path: 'missing.md', text: 'x', revision: 1 })).status).toBe(404);
    expect((await t.signed('write', { path: '.hidden.md', text: 'x' })).status).toBe(400);
    expect((await t.signed('write', { path: 'a.md', text: 'x', kind: 'person' })).status).toBe(400);
    const read = await t.call('GET', `${memoryBase()}/${note(made).id}`);
    expect(field<{ kind: string; createdBy: string | null }[]>(read.body, 'versions').map((row) => row.kind)).toEqual(['routine', 'agent']);
  });

  test('edit replaces one exact match, or every match with all, on the current version', async () => {
    await moved([{ path: 'a.md', text: 'one two two' }]);
    expect((await t.signed('edit', { path: 'a.md', old: 'three', new: 'x' })).status).toBe(409);
    const twice = await t.signed('edit', { path: 'a.md', old: 'two', new: 'x' });
    expect(twice.status).toBe(409);
    expect(field<string>(twice.body, 'error')).toContain('2 times');
    expect(note(await t.signed('edit', { path: 'a.md', old: 'one', new: '$& one' }))).toMatchObject({ revision: 2, text: '$& one two two' });
    expect(note(await t.signed('edit', { path: 'a.md', old: 'two', new: 'three', all: true }))).toMatchObject({ revision: 3, text: '$& one three three' });
    expect((await t.signed('edit', { path: 'a.md', old: '', new: 'x' })).status).toBe(400);
    expect((await t.signed('edit', { path: 'gone.md', old: 'a', new: 'b' })).status).toBe(404);
  });

  test('delete and move keep every version, and a move onto a deleted note keeps both histories', async () => {
    await moved([{ path: 'a.md', text: 'A' }, { path: 'b.md', text: 'B' }]);
    expect((await t.signed('move', { path: 'a.md', to: 'b.md' })).status).toBe(409);
    const movedNote = note(await t.signed('move', { path: 'a.md', to: 'folder/a.md' }));
    expect(movedNote).toMatchObject({ path: 'folder/a.md', revision: 2, text: 'A' });
    const gone = note(await t.signed('delete', { path: 'b.md' }));
    expect(gone).toMatchObject({ path: 'b.md', deleted: true, revision: 2, text: null });
    expect((await t.signed('delete', { path: 'b.md' })).status).toBe(404);
    const onto = note(await t.signed('move', { path: 'folder/a.md', to: 'b.md' }));
    expect(onto).toMatchObject({ id: gone.id, path: 'b.md', revision: 3, text: 'A' });
    const list = field<NoteRow[]>((await t.call('GET', memoryBase())).body, 'notes');
    expect(list.map((row) => [row.path, row.deleted, row.revision])).toEqual([['b.md', false, 3], ['folder/a.md', true, 3]]);
  });
});

describe('sync', () => {
  test('answers the set hash and only what changed since have, in pages', async () => {
    await moved([{ path: 'MEMORY.md', text: '# Index' }, { path: 'a.md', text: 'A' }, { path: 'b.md', text: 'B' }]);
    const full = await sync(null);
    expect(full.notes.map((row) => [row.path, row.text])).toEqual([['MEMORY.md', '# Index'], ['a.md', 'A'], ['b.md', 'B']]);
    expect(full.set).toBe(memorySetHash([{ path: 'MEMORY.md', sha256: sha('# Index') }, { path: 'a.md', sha256: sha('A') }, { path: 'b.md', sha256: sha('B') }]));
    expect(full.more).toBe(false);
    const same = await sync(full.seq);
    expect(same).toEqual({ moved: true, set: full.set, seq: full.seq, more: false, notes: [] });

    await t.signed('write', { path: 'a.md', text: 'A2', revision: 1 });
    await t.signed('delete', { path: 'b.md' });
    const delta = await sync(full.seq);
    expect(delta.notes.map((row) => [row.path, row.deleted, row.text])).toEqual([['a.md', false, 'A2'], ['b.md', true, null]]);
    expect(delta.set).toBe(memorySetHash([{ path: 'MEMORY.md', sha256: sha('# Index') }, { path: 'a.md', sha256: sha('A2') }]));
    expect(delta.seq).toBeGreaterThan(full.seq);

    t.deps.limits = { syncBytes: 2 };
    const first = await sync(0);
    expect(first.notes.map((row) => row.path)).toEqual(['MEMORY.md']);
    expect(first.more).toBe(true);
    const rest = await sync(first.seq);
    expect(rest.notes.map((row) => row.path)).toEqual(['a.md', 'b.md']);
    expect((await t.signed('sync', { have: -1 })).status).toBe(400);
  });

  test('never reaches another agent, and an agent whose key went is refused', async () => {
    await moved([{ path: 'mine.md', text: 'mine' }]);
    const other = await t.enroll(OTHER_AGENT);
    expect((await t.signed('import', { notes: [{ path: 'theirs.md', text: 'theirs' }] }, other)).status).toBe(200);
    expect((await sync()).notes.map((row) => row.path)).toEqual(['mine.md']);
    const stranger = await t.enroll(STRANGER_AGENT, TEST_STRANGER);
    const theirs = (await t.signed('sync', { have: 0 }, stranger)).body as unknown as Sync;
    expect(theirs).toMatchObject({ moved: false, notes: [] });
    expect((await t.signed('write', { path: 'mine.md', text: 'x' }, stranger)).status).toBe(409);

    await leaveOrganization(t.held.db, AGENT);
    const after = await t.signed('sync', { have: 0 });
    expect(after.status).toBe(401);
    expect(field<string>(after.body, 'code')).toBe('agent_key_missing');
    expect(field<boolean>((await t.call('GET', memoryBase())).body, 'moved')).toBe(true);
  });
});
