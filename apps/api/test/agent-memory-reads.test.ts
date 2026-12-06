import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { memoryReadDay, memoryReadsOf, moveMemoryReads, recordMemoryReads, type MemoryReadCount } from '@metro-labs/connectors/db/memory-reads';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const AGENT = 'agent000001';
const REMOTE = 'remote00001';
const THEIRS = 'agent000003';
const AT = Date.parse('2026-12-06T09:00:00.000Z');

let held: TestDb;

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
  await addAgent(held.db, AGENT, TEST_OWNER);
  await addRemoteAgent(held.db, REMOTE, TEST_OWNER);
  await addAgent(held.db, THEIRS, TEST_STRANGER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await held.close();
});

const read = (note: string, day: string, reads = 1, at = AT, agent = AGENT, owner = TEST_OWNER): MemoryReadCount => ({ owner, agent, note, day, reads, at });

const everything = (agent = AGENT, owner = TEST_OWNER): ReturnType<typeof memoryReadsOf> => memoryReadsOf(held.db, owner, agent, '0000-01-01', '9999-12-31');

describe('memory read counts', () => {
  test('the day is the UTC day of the read', () => {
    expect(memoryReadDay(Date.parse('2026-12-06T23:59:59.999Z'))).toBe('2026-12-06');
    expect(memoryReadDay(Date.parse('2026-12-07T00:00:00.000Z'))).toBe('2026-12-07');
    expect(memoryReadDay(Date.parse('2026-12-07T01:30:00.000+02:00'))).toBe('2026-12-06');
  });

  test('add up per note and day, in one batch and across batches, keeping the latest read', async () => {
    await recordMemoryReads(held.db, [read('note0000001', '2026-12-06', 1, AT + 5), read('note0000001', '2026-12-06', 2, AT), read('note0000002', '2026-12-05')]);
    await recordMemoryReads(held.db, [read('note0000001', '2026-12-06', 4, AT - 1000), read('note0000001', '2026-12-07', 1, AT + 86_400_000)]);
    await recordMemoryReads(held.db, []);
    expect(await everything()).toEqual([
      { note: 'note0000002', day: '2026-12-05', reads: 1, lastAt: AT },
      { note: 'note0000001', day: '2026-12-06', reads: 7, lastAt: AT + 5 },
      { note: 'note0000001', day: '2026-12-07', reads: 1, lastAt: AT + 86_400_000 },
    ]);
  });

  test('a read is kept only for an agent of that organization, without failing the others', async () => {
    await recordMemoryReads(held.db, [read('note0000001', '2026-12-06'), read('note0000009', '2026-12-06', 1, AT, THEIRS, TEST_OWNER), read('note0000009', '2026-12-06', 1, AT, 'nosuchagent', TEST_OWNER), read('note0000009', '2026-12-06', 1, AT, REMOTE)]);
    expect((await everything()).map((row) => row.note)).toEqual(['note0000001']);
    expect((await everything(REMOTE)).map((row) => row.note)).toEqual(['note0000009']);
    expect(await everything(THEIRS, TEST_STRANGER)).toEqual([]);
    expect(await everything(AGENT, TEST_STRANGER)).toEqual([]);
  });

  test('a range is read per agent, both days included, in day then note order', async () => {
    await recordMemoryReads(held.db, ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].flatMap((day) => [read('note0000002', day), read('note0000001', day)]));
    await recordMemoryReads(held.db, [read('note0000001', '2026-12-02', 1, AT, REMOTE)]);
    const rows = await memoryReadsOf(held.db, TEST_OWNER, AGENT, '2026-12-02', '2026-12-03');
    expect(rows.map((row) => [row.day, row.note])).toEqual([['2026-12-02', 'note0000001'], ['2026-12-02', 'note0000002'], ['2026-12-03', 'note0000001'], ['2026-12-03', 'note0000002']]);
  });

  test('a large batch is written in parts', async () => {
    const many = Array.from({ length: 1201 }, (_, n) => read(`note${String(n).padStart(7, '0')}`, '2026-12-06'));
    await recordMemoryReads(held.db, [...many, ...many]);
    const rows = await everything();
    expect(rows).toHaveLength(1201);
    expect(rows.every((row) => row.reads === 2)).toBe(true);
  });

  test('move with their agent, and go with it', async () => {
    await recordMemoryReads(held.db, [read('note0000001', '2026-12-06', 3), read('note0000002', '2026-12-06', 1, AT, REMOTE)]);
    expect(await moveMemoryReads(held.db, AGENT, TEST_STRANGER, TEST_OWNER)).toBe(0);
    expect(await moveMemoryReads(held.db, AGENT, TEST_OWNER, TEST_STRANGER)).toBe(1);
    expect(await everything()).toEqual([]);
    expect(await everything(AGENT, TEST_STRANGER)).toEqual([{ note: 'note0000001', day: '2026-12-06', reads: 3, lastAt: AT }]);
    expect(await everything(REMOTE)).toHaveLength(1);
    await held.db.execute(sql`DELETE FROM agents WHERE id = ${REMOTE}`);
    expect((await held.client.query('SELECT agent FROM memory_reads')).rows).toEqual([{ agent: AGENT }]);
  });

  test('the database refuses a day that is not a day, or a count below one', async () => {
    const insert = (day: string, reads: number): Promise<boolean> =>
      held.client.query('INSERT INTO memory_reads (owner, agent, note, day, reads, last_at) VALUES ($1, $2, $3, $4, $5, 1)', [TEST_OWNER, AGENT, 'note0000001', day, reads]).then(() => true, () => false);
    expect(await insert('2026-12-6', 1)).toBe(false);
    expect(await insert('06/12/2026', 1)).toBe(false);
    expect(await insert('2026-12-06', 0)).toBe(false);
    expect(await insert('2026-12-06', 1)).toBe(true);
  });
});
