import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_OWNER } from './identity-helper.ts';
import { addAgent, MIGRATIONS, PGLITE_START_MS, testDb, type TestDb } from './pglite-db.ts';

const TAG = '0074_model_call_held';
const BOX = 'agent000001';
const AT = Date.parse('2026-12-19T09:00:00.000Z');

let held: TestDb;

const COLUMNS = 'id, owner, agent, origin, lane, kind, model, attempt, outcome, status, input_tokens, output_tokens, cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, ms, at';
const VALUES = `$1, '${TEST_OWNER}', '${BOX}', 'box', 'main', 'main', 'claude-opus-5-5', 1, 'ok', 200, 1, 1, 0, 0, 0, 1, ${String(AT)}`;
const OLD_INSERT = `INSERT INTO model_calls (${COLUMNS}) VALUES (${VALUES})`;
const NEW_INSERT = `INSERT INTO model_calls (${COLUMNS}, held) VALUES (${VALUES}, $2)`;

beforeAll(async () => {
  held = await testDb();
  await addAgent(held.db, BOX, TEST_OWNER);
}, PGLITE_START_MS);
afterAll(async () => {
  await held.close();
});

test('0074 is journaled after 0073', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
  const before = journal.entries.find((entry) => entry.idx === 73);
  const added = journal.entries.find((entry) => entry.idx === 74);
  expect(added).toMatchObject({ tag: TAG });
  expect(added?.when ?? 0).toBeGreaterThan(before?.when ?? Number.MAX_SAFE_INTEGER);
});

test('after 0074 the models a call skipped are an optional short text, and a writer that does not name them still records calls', async () => {
  const columns = await held.client.query<{ is_nullable: string; data_type: string; column_default: string | null }>("SELECT is_nullable, data_type, column_default FROM information_schema.columns WHERE table_name = 'model_calls' AND column_name = 'held'");
  expect(columns.rows).toEqual([{ is_nullable: 'YES', data_type: 'text', column_default: null }]);
  const list = JSON.stringify([{ model: 'gpt-6.3-astra', connection: 'conn0000001', until: AT + 3_600_000, kind: 'limit' }]);
  await held.client.query(OLD_INSERT, ['callold0001']);
  await held.client.query(NEW_INSERT, ['callnew0001', list]);
  await held.client.query(NEW_INSERT, ['callnew0002', '[]']);
  await expect(held.client.query(NEW_INSERT, ['callnew0003', 'x'.repeat(2_049)])).rejects.toThrow('model_calls_held_check');
  const rows = await held.client.query<{ id: string; held: string | null }>('SELECT id, held FROM model_calls ORDER BY id');
  expect(rows.rows).toEqual([
    { id: 'callnew0001', held: list },
    { id: 'callnew0002', held: '[]' },
    { id: 'callold0001', held: null },
  ]);
});
