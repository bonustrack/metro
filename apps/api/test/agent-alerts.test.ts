import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { recordModelCalls, type NewModelCall } from '@metro-labs/connectors/db/model-calls';
import { handleAgentAlertsRequest } from '../src/agents/alerts-api.ts';
import { auth, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const NOW = Date.parse('2026-12-09T15:30:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LISA = 'agentlisa01';
const ROSA = 'agentrosa01';
const DASHBOARD = 'remote00001';
const THEIRS = 'agenttheirs';

let held: TestDb;
let server: Server;
let base = '';
let serial = 0;

const call = (agent: string | null, minutesAgo: number, outcome: string, over: Partial<NewModelCall> = {}): NewModelCall => ({
  id: `call${String((serial += 1)).padStart(7, '0')}`,
  owner: TEST_OWNER,
  agent,
  userId: null,
  origin: 'box',
  token: null,
  lane: 'main',
  kind: 'main',
  connection: 'conn0000001',
  provider: 'codex',
  model: 'gpt-5.2',
  attempt: 0,
  outcome,
  status: outcome === 'ok' ? 200 : outcome === 'rate_limited' ? 429 : 500,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  costMicros: null,
  ms: 100,
  firstTokenMs: null,
  at: NOW - minutesAgo * MINUTE,
  effort: null,
  ...over,
});

interface Alert {
  agent: string;
  kind: string;
  since: number;
  reason: string;
  failures: number;
}

async function alerts(owner = TEST_OWNER, role: 'admin' | 'member' = 'admin'): Promise<Alert[]> {
  const res = await fetch(`${base}/api/agents/alerts`, { headers: { authorization: await auth(owner, role) } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { alerts: Alert[] }).alerts;
}

beforeAll(async () => {
  held = await testDb();
  const deps = { keys: await testKeys(), db: () => held.db, now: () => NOW };
  server = createServer((req, res) => {
    if (!handleAgentAlertsRequest(req, res, deps)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addAgent(held.db, LISA, TEST_OWNER);
  await addAgent(held.db, ROSA, TEST_OWNER);
  await addRemoteAgent(held.db, DASHBOARD, TEST_OWNER, 'Dashboard');
  await addAgent(held.db, THEIRS, TEST_STRANGER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  await held.close();
});

describe('the model alerts of an organization', () => {
  test('an agent whose calls all failed since its last ok is failing, with the first failure, the count and the most frequent outcome', async () => {
    await recordModelCalls(held.db, [
      call(LISA, 120, 'ok'),
      call(LISA, 90, 'rate_limited'),
      call(LISA, 80, 'refused'),
      call(LISA, 60, 'rate_limited'),
      call(LISA, 30, 'rate_limited'),
      call(LISA, 20, 'cancelled'),
      call(ROSA, 60, 'ok'),
    ]);
    expect(await alerts()).toEqual([{ agent: LISA, kind: 'model', since: NOW - 90 * MINUTE, reason: 'rate_limited', failures: 4 }]);
  });

  test('an agent with no ok in the last 24 hours counts only the failures of those 24 hours', async () => {
    await recordModelCalls(held.db, [call(LISA, 30 * 60, 'ok'), call(LISA, 25 * 60, 'provider_error'), call(LISA, 23 * 60, 'provider_error'), call(LISA, 12 * 60, 'no_route'), call(LISA, 60, 'no_route'), call(LISA, 50, 'no_route')]);
    expect(await alerts()).toEqual([{ agent: LISA, kind: 'model', since: NOW - 23 * HOUR, reason: 'no_route', failures: 4 }]);
  });

  test('one ok attempt ends it: a fallback that answered after the failures, or a later request', async () => {
    await recordModelCalls(held.db, [
      call(LISA, 60, 'rate_limited'),
      call(LISA, 50, 'rate_limited'),
      call(LISA, 40, 'rate_limited'),
      call(LISA, 39, 'ok', { attempt: 1 }),
      call(ROSA, 60, 'refused'),
      call(ROSA, 50, 'refused'),
      call(ROSA, 40, 'refused'),
      call(ROSA, 5, 'ok'),
    ]);
    expect(await alerts()).toEqual([]);
  });

  test('cancelled attempts neither fail nor recover, and fewer than 3 failures is not failing', async () => {
    await recordModelCalls(held.db, [call(LISA, 60, 'provider_error'), call(LISA, 50, 'cancelled'), call(LISA, 40, 'cancelled'), call(LISA, 30, 'provider_error'), call(LISA, 20, 'cancelled')]);
    expect(await alerts()).toEqual([]);
    await recordModelCalls(held.db, [call(LISA, 15, 'provider_error')]);
    expect(await alerts()).toEqual([{ agent: LISA, kind: 'model', since: NOW - 60 * MINUTE, reason: 'provider_error', failures: 3 }]);
  });

  test('failures that started less than 10 minutes ago are not failing yet', async () => {
    await recordModelCalls(held.db, [call(LISA, 9, 'rate_limited'), call(LISA, 5, 'rate_limited'), call(LISA, 1, 'rate_limited'), call(LISA, 0, 'rate_limited')]);
    expect(await alerts()).toEqual([]);
    await recordModelCalls(held.db, [call(LISA, 10, 'rate_limited')]);
    expect((await alerts()).map((alert) => [alert.agent, alert.failures])).toEqual([[LISA, 5]]);
  });

  test('an agent without a server counts, through its access keys', async () => {
    await recordModelCalls(held.db, [10, 20, 30].map((ago) => call(DASHBOARD, ago, 'refused', { origin: 'key', token: 'tok00000001', kind: 'external' })));
    expect(await alerts()).toEqual([{ agent: DASHBOARD, kind: 'model', since: NOW - 30 * MINUTE, reason: 'refused', failures: 3 }]);
  });

  test('calls of a member key, of an agent no longer listed and of another organization are left out', async () => {
    await recordModelCalls(held.db, [
      ...[10, 20, 30].map((ago) => call(null, ago, 'rate_limited', { origin: 'key', token: 'tok00000002', userId: 'user_01MEMBER', kind: 'external' })),
      ...[10, 20, 30].map((ago) => call('agentgone01', ago, 'rate_limited')),
      ...[10, 20, 30].map((ago) => call(THEIRS, ago, 'rate_limited', { owner: TEST_STRANGER })),
      ...[10, 20, 30].map((ago) => call(LISA, ago, 'rate_limited', { owner: TEST_STRANGER })),
    ]);
    expect(await alerts()).toEqual([]);
    expect((await alerts(TEST_STRANGER)).map((alert) => alert.agent)).toEqual([THEIRS]);
  });

  test('a member gets an empty list, no session is 401 and only GET is answered', async () => {
    await recordModelCalls(held.db, [10, 20, 30].map((ago) => call(LISA, ago, 'rate_limited')));
    expect(await alerts(TEST_OWNER, 'member')).toEqual([]);
    expect((await alerts()).map((alert) => alert.agent)).toEqual([LISA]);
    expect((await fetch(`${base}/api/agents/alerts`)).status).toBe(401);
    expect((await fetch(`${base}/api/agents/alerts`, { method: 'POST', headers: { authorization: await auth(TEST_OWNER) } })).status).toBe(405);
  });
});
