import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chatModels, chatSpend, heldText, modelWindowsOf, recordModelCalls, replyHolds, replyModels, saveModelWindows, type HeldModel, type NewModelCall } from '@metro-labs/connectors/db/model-calls';
import { modelCalls } from '../src/db/schema.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, addRemoteAgent, PGLITE_START_MS, testDb, type TestDb } from './pglite-db.ts';

const BOX = 'agent000001';
const REMOTE = 'remote00001';
const AT = Date.parse('2026-10-26T09:00:00.000Z');

let held: TestDb;

const call = (over: Partial<NewModelCall> = {}): NewModelCall => ({
  id: `call${String(Math.random()).slice(2, 9)}`,
  owner: TEST_OWNER,
  agent: BOX,
  origin: 'box',
  token: null,
  lane: 'main',
  kind: 'main',
  connection: 'conn0000001',
  provider: 'anthropic',
  model: 'claude-sonnet-5-5',
  attempt: 0,
  outcome: 'ok',
  status: 200,
  inputTokens: 12,
  outputTokens: 34,
  cacheReadTokens: 56_000,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 789,
  costMicros: 4_321,
  ms: 2_500,
  firstTokenMs: 700,
  at: AT,
  effort: null,
  ...over,
});

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);
beforeEach(async () => {
  await held.reset();
  await addAgent(held.db, BOX, TEST_OWNER);
  await addRemoteAgent(held.db, REMOTE, TEST_OWNER, 'Dashboard');
});
afterAll(async () => {
  await held.close();
});

describe('model calls', () => {
  test('a batch is written with the name each agent had at that moment, and nothing for an empty batch', async () => {
    await recordModelCalls(held.db, []);
    await recordModelCalls(held.db, [call(), call({ agent: REMOTE, origin: 'key', token: 'tok00000001', lane: 'workers', kind: 'external', costMicros: null, firstTokenMs: null })]);
    const rows = await held.db.select().from(modelCalls).orderBy(modelCalls.agent);
    expect(rows.map((row) => [row.agent, row.agentName, row.origin, row.token])).toEqual([
      [BOX, 'agent000001.tail0000.ts.net', 'box', null],
      [REMOTE, 'Dashboard', 'key', 'tok00000001'],
    ]);
    expect(rows[0]).toMatchObject({ cacheReadTokens: 56_000, cacheWrite1hTokens: 789, costMicros: 4_321, firstTokenMs: 700 });
  });

  test("a chat's spend is the price of its calls, for the main thread and for each worker with the worker above it", async () => {
    const chat = 'chat0000001';
    await recordModelCalls(held.db, [
      call({ chat, costMicros: 1_000 }),
      call({ chat, costMicros: 500 }),
      call({ chat, worker: 'w1', lane: 'workers', costMicros: 2_000 }),
      call({ chat, worker: 'w2', parent: 'w1', lane: 'workers', costMicros: 300 }),
      call({ chat, worker: 'w2', parent: 'w1', lane: 'workers', costMicros: 400 }),
      call({ chat, worker: 'w3', lane: 'workers', costMicros: null }),
      call({ chat: 'chat0000002', costMicros: 9_000 }),
      call({ chat, owner: TEST_STRANGER, costMicros: 9_000 }),
      call({ chat, agent: REMOTE, origin: 'key', token: 'tok00000001', kind: 'external', costMicros: 9_000 }),
      call({ costMicros: 9_000 }),
    ]);
    expect(await chatSpend(held.db, TEST_OWNER, [BOX], chat)).toEqual([
      { worker: 'w1', parent: null, micros: 2_000 },
      { worker: null, parent: null, micros: 1_500 },
      { worker: 'w2', parent: 'w1', micros: 700 },
    ]);
    expect(await chatSpend(held.db, TEST_OWNER, [BOX], 'chat0000009')).toEqual([]);
  });

  test('the models a chat used are the ones that answered, per thread and worker, with the provider, the tokens and the cost, most used first', async () => {
    const chat = 'chat0000003';
    const gpt = { provider: 'codex', model: 'gpt-6.3-astra', costMicros: null };
    await recordModelCalls(held.db, [
      call({ chat }),
      call({ chat }),
      call({ chat, ...gpt }),
      call({ chat, worker: 'w1', lane: 'workers', ...gpt }),
      call({ chat, worker: 'w2', parent: 'w1', lane: 'workers', provider: 'openrouter', model: 'z-ai/glm-5.3' }),
      call({ chat, worker: 'w1', lane: 'workers', provider: 'routeway', model: 'never-answered', outcome: 'provider_error', status: 503 }),
      call({ chat: 'chat0000002', model: 'another-chat' }),
      call({ chat, owner: TEST_STRANGER, model: 'another-organization' }),
      call({ chat, agent: REMOTE, origin: 'key', token: 'tok00000001', kind: 'external', model: 'another-agent' }),
    ]);
    expect(await chatModels(held.db, TEST_OWNER, [BOX], chat)).toEqual([
      { worker: null, parent: null, connection: 'conn0000001', provider: 'anthropic', model: 'claude-sonnet-5-5', calls: 2, tokens: 113_670, micros: 8_642 },
      { worker: null, parent: null, connection: 'conn0000001', provider: 'codex', model: 'gpt-6.3-astra', calls: 1, tokens: 56_835, micros: 0 },
      { worker: 'w1', parent: null, connection: 'conn0000001', provider: 'codex', model: 'gpt-6.3-astra', calls: 1, tokens: 56_835, micros: 0 },
      { worker: 'w2', parent: 'w1', connection: 'conn0000001', provider: 'openrouter', model: 'z-ai/glm-5.3', calls: 1, tokens: 56_835, micros: 4_321 },
    ]);
    expect(await chatModels(held.db, TEST_OWNER, [BOX], 'chat0000009')).toEqual([]);
  });

  test('the same model through two accounts of the same provider is two rows, each with its account', async () => {
    const chat = 'chat0000004';
    await recordModelCalls(held.db, [call({ chat }), call({ chat }), call({ chat, connection: 'conn0000002' })]);
    expect((await chatModels(held.db, TEST_OWNER, [BOX], chat)).map((row) => [row.connection, row.provider, row.model, row.calls])).toEqual([
      ['conn0000001', 'anthropic', 'claude-sonnet-5-5', 2],
      ['conn0000002', 'anthropic', 'claude-sonnet-5-5', 1],
    ]);
  });

  test('each reply gets the models of the main thread that answered or hit their limit inside its own time, never a worker, a chore or a gap', async () => {
    const chat = 'chat0000005';
    const astra = { provider: 'codex', model: 'gpt-6.3-astra', connection: 'conn0000002' };
    await recordModelCalls(held.db, [
      call({ chat, at: AT + 10, ...astra, outcome: 'rate_limited', status: 429 }),
      call({ chat, at: AT + 20 }),
      call({ chat, at: AT + 100 }),
      call({ chat, at: AT + 50, worker: 'w1', lane: 'workers', kind: 'subagent', model: 'a-worker' }),
      call({ chat, at: AT + 60, kind: 'chore', model: 'a-chore' }),
      call({ chat, at: AT + 70, kind: 'compaction', model: 'a-compaction' }),
      call({ chat, at: AT + 80, ...astra, outcome: 'provider_error', status: 500 }),
      call({ chat, at: AT + 90, ...astra, outcome: 'rate_limited', status: 402 }),
      call({ chat, at: AT + 150, model: 'between-replies' }),
      call({ chat, at: AT + 201, ...astra }),
      call({ chat, at: AT + 300, ...astra }),
      call({ chat, at: AT + 301, model: 'after-the-reply' }),
      call({ chat: 'chat0000002', at: AT + 20, model: 'another-chat' }),
      call({ chat, at: AT + 20, owner: TEST_STRANGER, model: 'another-organization' }),
    ]);
    const windows = [{ message: 'reply000001', after: AT, until: AT + 100 }, { message: 'reply000002', after: AT + 200, until: AT + 300 }];
    const rows = (await replyModels(held.db, TEST_OWNER, BOX, chat, windows)).sort((a, b) => a.message.localeCompare(b.message) || a.model.localeCompare(b.model));
    expect(rows).toEqual([
      { message: 'reply000001', model: 'claude-sonnet-5-5', connection: 'conn0000001', limited: false },
      { message: 'reply000001', model: 'gpt-6.3-astra', connection: 'conn0000002', limited: true },
      { message: 'reply000002', model: 'gpt-6.3-astra', connection: 'conn0000002', limited: false },
    ]);
    expect(await replyModels(held.db, TEST_OWNER, BOX, chat, [])).toEqual([]);
    expect(await replyModels(held.db, TEST_OWNER, BOX, chat, [{ message: 'reply000003', after: AT + 100, until: AT + 100 }, { message: 'reply000004', after: AT + 300, until: AT + 301 }])).toEqual([
      { message: 'reply000004', model: 'after-the-reply', connection: 'conn0000001', limited: false },
    ]);
  });

  test('each reply gets the lists of models its main thread calls skipped as held, once per different list, and a call from an older gateway brings none', async () => {
    const chat = 'chat0000006';
    const astra: HeldModel = { model: 'gpt-6.3-astra', connection: 'conn0000002', until: AT + 3_600_000, kind: 'limit' };
    const signIn: HeldModel = { model: 'gpt-6.3-astra', connection: 'conn0000003', until: null, kind: 'sign-in' };
    await recordModelCalls(held.db, [
      call({ chat, at: AT + 10, held: heldText([astra]) }),
      call({ chat, at: AT + 20, held: heldText([astra]) }),
      call({ chat, at: AT + 30, held: heldText([astra, signIn]) }),
      call({ chat, at: AT + 40 }),
      call({ chat, at: AT + 50, worker: 'w1', lane: 'workers', kind: 'subagent', held: heldText([]) }),
      call({ chat, at: AT + 60, outcome: 'provider_error', status: 500, held: heldText([]) }),
      call({ chat, at: AT + 210, held: heldText([]) }),
      call({ chat, at: AT + 220, held: 'not json' }),
      call({ chat, at: AT + 150, held: heldText([]) }),
    ]);
    const windows = [{ message: 'reply000001', after: AT, until: AT + 100 }, { message: 'reply000002', after: AT + 200, until: AT + 300 }];
    const rows = (await replyHolds(held.db, TEST_OWNER, BOX, chat, windows)).sort((a, b) => a.message.localeCompare(b.message) || a.held.length - b.held.length);
    expect(rows).toEqual([
      { message: 'reply000001', held: [astra] },
      { message: 'reply000001', held: [astra, signIn] },
      { message: 'reply000002', held: [] },
    ]);
    expect(await replyHolds(held.db, TEST_OWNER, BOX, chat, [])).toEqual([]);
    expect(await replyHolds(held.db, TEST_STRANGER, BOX, chat, windows)).toEqual([]);
  });

  test('a stored list that is not a list of held models is dropped, and an entry it cannot use is left out', async () => {
    const chat = 'chat0000007';
    const good = { model: 'gpt-6.3-astra', connection: 'conn0000002', until: AT, kind: 'limit' };
    const texts = ['{}', 'null', '"text"', '[null, 7, "x", {"model": "m"}]', JSON.stringify([good, { ...good, kind: 'later' }, { ...good, model: 5 }, { ...good, until: 'soon' }]), `[${JSON.stringify(good).replace(String(AT), '1e999')}]`];
    await recordModelCalls(held.db, texts.map((text, at) => call({ chat, at: AT + 10 + at, held: text })));
    const rows = (await replyHolds(held.db, TEST_OWNER, BOX, chat, [{ message: 'reply000001', after: AT, until: AT + 100 }])).map((row) => row.held).sort((a, b) => a.length - b.length);
    expect(rows).toEqual([[], [{ ...good, until: null }], [good, { ...good, until: null }]]);
  });

  test('the list a call skipped stays small: nine models at most, names clipped, never longer than the column allows', () => {
    const one = (at: number): HeldModel => ({ model: `model-${String(at)}`, connection: `conn000000${String(at)}`, until: AT, kind: 'limit' });
    expect(heldText([])).toBe('[]');
    expect(JSON.parse(heldText([one(1)]))).toEqual([one(1)]);
    expect((JSON.parse(heldText(Array.from({ length: 12 }, (_, at) => one(at)))) as HeldModel[]).map((held) => held.model)).toEqual(Array.from({ length: 9 }, (_, at) => `model-${String(at)}`));
    const long = JSON.parse(heldText([{ model: 'm'.repeat(500), connection: 'c'.repeat(500), until: null, kind: 'error' }])) as HeldModel[];
    expect(long[0]?.model).toHaveLength(128);
    expect(long[0]?.connection).toHaveLength(64);
    const quoted = heldText(Array.from({ length: 9 }, () => ({ model: '"'.repeat(128), connection: '"'.repeat(64), until: AT, kind: 'limit' as const })));
    expect(quoted.length).toBeLessThanOrEqual(2_048);
    expect((JSON.parse(quoted) as HeldModel[]).length).toBeGreaterThan(0);
  });

  test('the database refuses a key call without its key, a box call with one, and an unknown lane', async () => {
    await expect(recordModelCalls(held.db, [call({ origin: 'key', token: null })])).rejects.toThrow();
    await expect(recordModelCalls(held.db, [call({ origin: 'box', token: 'tok00000001' })])).rejects.toThrow();
    await expect(recordModelCalls(held.db, [call({ lane: 'helpers' })])).rejects.toThrow();
    await expect(recordModelCalls(held.db, [call({ inputTokens: -1 })])).rejects.toThrow();
  });
});

describe('model usage windows', () => {
  test('a save replaces the windows of that connection and leaves other connections and owners alone', async () => {
    await saveModelWindows(held.db, TEST_OWNER, 'conn0000001', [{ label: '5 hours', used: 0.4, resetAt: AT + 1, detail: null }, { label: 'Weekly, all models', used: 0.1, resetAt: null, detail: null }], AT);
    await saveModelWindows(held.db, TEST_OWNER, 'conn0000002', [{ label: '5 hours', used: 0.9, resetAt: null, detail: 'key limit' }], AT);
    await saveModelWindows(held.db, TEST_STRANGER, 'conn0000009', [{ label: '5 hours', used: 1, resetAt: null, detail: null }], AT);
    await saveModelWindows(held.db, TEST_OWNER, 'conn0000001', [{ label: '5 hours', used: 0.6, resetAt: AT + 2, detail: null }], AT + 5);
    const mine = (await modelWindowsOf(held.db, TEST_OWNER)).map((w) => [w.connection, w.label, Math.round((w.used ?? 0) * 100), w.at]).sort();
    expect(mine).toEqual([
      ['conn0000001', '5 hours', 60, AT + 5],
      ['conn0000002', '5 hours', 90, AT],
    ]);
    await saveModelWindows(held.db, TEST_OWNER, 'conn0000002', [], AT + 9);
    expect((await modelWindowsOf(held.db, TEST_OWNER)).map((w) => w.connection)).toEqual(['conn0000001']);
    expect(await modelWindowsOf(held.db, TEST_STRANGER)).toHaveLength(1);
  });
});
