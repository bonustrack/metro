import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { recordCall } from '@metro-labs/connectors/db/mcp-calls';
import { recordModelCalls, type NewModelCall } from '@metro-labs/connectors/db/model-calls';
import { moveAgentRows } from '../src/db/servers.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, PGLITE_START_MS, testDb, type TestDb } from './pglite-db.ts';

const MOVED = 'agentmoved1';
const STAYS = 'agentstays1';
const THIRD = 'org_01TESTTHIRD00000';

let held: TestDb;

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

afterAll(async () => {
  await held.close();
});

const call = (id: string, owner: string, agent: string) => ({ id, owner, agent, connector: 'connector01', connectorKey: 'gmail', connectorName: 'Gmail', tool: 'read', outcome: 'ok', ms: 12, at: 1_796_000_000_000, kind: 'call' });

const usage = (id: string, owner: string, agent: string): NewModelCall => ({
  id, owner, agent, origin: 'box', token: null, lane: 'main', kind: 'message', connection: 'connection1', provider: 'codex', model: 'gpt-6.2-astra', attempt: 1, outcome: 'ok', status: 200,
  inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, costMicros: null, ms: 900, firstTokenMs: 300, at: 1_796_000_000_000, effort: 'low',
});

beforeEach(async () => {
  await held.reset();
  await addAgent(held.db, MOVED, TEST_OWNER);
  await addAgent(held.db, STAYS, TEST_OWNER);
  for (const [id, owner, agent] of [['callmoved01', TEST_OWNER, MOVED], ['callmoved02', TEST_OWNER, MOVED], ['callstays01', TEST_OWNER, STAYS], ['callthird01', THIRD, MOVED]] as const) await recordCall(held.db, call(id, owner, agent));
  await recordModelCalls(held.db, [usage('usemoved001', TEST_OWNER, MOVED), usage('usestays001', TEST_OWNER, STAYS), usage('usethird001', THIRD, MOVED)]);
});

const owners = async (table: 'mcp_calls' | 'model_calls'): Promise<Record<string, string>> => {
  const rows = (await held.client.query<{ id: string; owner: string }>(`SELECT id, owner FROM ${table} ORDER BY id`)).rows;
  return Object.fromEntries(rows.map((row) => [row.id, row.owner]));
};

describe('an agent moved to another organization', () => {
  test('takes its own connector calls and model usage with it, and nothing else', async () => {
    await held.db.transaction((tx) => moveAgentRows(tx, MOVED, TEST_OWNER, TEST_STRANGER, async () => {}));
    expect(await owners('mcp_calls')).toEqual({ callmoved01: TEST_STRANGER, callmoved02: TEST_STRANGER, callstays01: TEST_OWNER, callthird01: THIRD });
    expect(await owners('model_calls')).toEqual({ usemoved001: TEST_STRANGER, usestays001: TEST_OWNER, usethird001: THIRD });
  });

  test('moves no history when the agent is not in the organization it is moved from', async () => {
    const before = [await owners('mcp_calls'), await owners('model_calls')];
    expect(await held.db.transaction((tx) => moveAgentRows(tx, MOVED, THIRD, TEST_STRANGER, async () => {}))).toEqual([]);
    expect([await owners('mcp_calls'), await owners('model_calls')]).toEqual(before);
  });

  test('a carry that fails rolls the history back with the rest of the move', async () => {
    const before = [await owners('mcp_calls'), await owners('model_calls')];
    await expect(held.db.transaction((tx) => moveAgentRows(tx, MOVED, TEST_OWNER, TEST_STRANGER, () => Promise.reject(new Error('memory did not open'))))).rejects.toThrow('memory did not open');
    expect([await owners('mcp_calls'), await owners('model_calls')]).toEqual(before);
  });
});
