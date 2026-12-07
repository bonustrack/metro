import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import { importMemory } from '../src/memory/import.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { AGENT, field, memoryBase, OTHER_AGENT, STRANGER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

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

const paths = async (): Promise<string[]> => field<NoteRow[]>((await t.call('GET', memoryBase())).body, 'notes').map((row) => row.path);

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

describe('the signed agent routes', () => {
  test('keep only the import: the old copy routes are gone', async () => {
    for (const name of ['sync', 'write', 'edit', 'delete', 'move']) expect((await t.signed(name, { have: 0, path: 'a.md', text: 'x' })).status).toBe(404);
  });

  test('never reach another agent, and an agent whose key went is refused', async () => {
    expect((await t.signed('import', { notes: [{ path: 'mine.md', text: 'mine' }] })).status).toBe(200);
    const other = await t.enroll(OTHER_AGENT);
    expect((await t.signed('import', { notes: [{ path: 'theirs.md', text: 'theirs' }] }, other)).status).toBe(200);
    expect(await paths()).toEqual(['mine.md']);
    const stranger = await t.enroll(STRANGER_AGENT, TEST_STRANGER);
    expect((await t.signed('import', { notes: [{ path: 'x.md', text: 'x' }] }, stranger)).status).toBe(200);
    expect(await paths()).toEqual(['mine.md']);

    await leaveOrganization(t.held.db, AGENT);
    const after = await t.signed('import', { notes: [] });
    expect(after.status).toBe(401);
    expect(field<string>(after.body, 'code')).toBe('agent_key_missing');
    expect(field<boolean>((await t.call('GET', memoryBase())).body, 'moved')).toBe(true);
  });
});
