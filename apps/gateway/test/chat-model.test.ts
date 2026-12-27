import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import type { Database } from '@metro-labs/connectors/db/database';
import { modelCalls, modelConnections } from '@metro-labs/connectors/db/schema';
import { sealModelSecret } from '@metro-labs/connectors/model-secret';
import { quietProviderText } from '@metro-labs/inference/failures';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { addBox, addConnection, addKey, addRemote, listen, MASTER, PGLITE_START_MS, setRoute, startApp, testDb, type TestApp } from './helpers.ts';

const BOX = 'agent000001';
const REMOTE = 'remote00001';
const ROUTED = 'connRouted1';
const PICKED = 'connPicked1';
const WORKERS = 'connWorker1';
const SIGNED_OUT = 'connSignOut';
const STRANGER = 'connOther01';
const OUTSIDE = 'connOutside';
const BUSY = 'claude-busy';
const GEMINI = 'connGemini1';
const WORKER = { 'x-claude-code-agent-id': 'a0248f42' };

interface Seen {
  model: string;
  key: unknown;
  picked: unknown;
}

const seen: Seen[] = [];
const told: string[] = [];

function answer(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const sent = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: unknown; system?: unknown };
    const model = String(sent.model);
    if (typeof sent.system === 'string') told.push(sent.system);
    seen.push({ model, key: req.headers['x-api-key'], picked: req.headers['x-metro-model'] });
    if (model === BUSY) {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '30' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: `from ${model}` }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 } }));
  });
}

let held: { db: Database; client: PGlite };
let upstream: { server: import('node:http').Server; base: string };
let app: TestApp;
let boxToken = '';

async function addStranger(db: Database): Promise<void> {
  const owner = 'org_01SOMEONEELSE0000';
  const at = '2026-12-04T00:00:00.000Z';
  const secret = sealModelSecret(MASTER, { owner, id: STRANGER }, { kind: 'key', apiKey: 'sk-ant-other-org' });
  await db.insert(modelConnections).values({ id: STRANGER, owner, provider: 'anthropic', label: 'Their account', model: '', secret, createdBy: 'user_01OTHER', createdAt: at, updatedAt: at });
}

beforeAll(async () => {
  quietProviderText();
  held = await testDb();
  upstream = await listen(answer);
}, PGLITE_START_MS);

beforeEach(async () => {
  resetGatewayState();
  await held.client.exec('TRUNCATE "model_calls", "model_routes", "model_connections", "agent_tokens", "agent_keys", "agents" CASCADE');
  seen.length = 0;
  told.length = 0;
  boxToken = await addBox(held.db, BOX);
  await addRemote(held.db, REMOTE);
  await addConnection(held.db, ROUTED, 'anthropic', { kind: 'key', apiKey: 'sk-ant-routed' });
  await addConnection(held.db, PICKED, 'anthropic', { kind: 'key', apiKey: 'sk-ant-picked' });
  await addConnection(held.db, WORKERS, 'anthropic', { kind: 'key', apiKey: 'sk-ant-workers' });
  await held.db.insert(modelConnections).values({ id: SIGNED_OUT, owner: 'org_01TESTOWNER000000', provider: 'anthropic', label: 'Signed out', model: '', secret: null, createdBy: 'user_01TEST', createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z' });
  await addConnection(held.db, OUTSIDE, 'anthropic', { kind: 'key', apiKey: 'sk-ant-outside' });
  await addStranger(held.db);
  const fallbacks = [{ connection: PICKED, model: 'claude-opus-5-5' }, { connection: SIGNED_OUT, model: 'claude-opus-5-5' }];
  await setRoute(held.db, { primary: { connection: ROUTED, model: 'claude-sonnet-5-5' }, fallbacks, helpers: { primary: { connection: WORKERS, model: 'claude-haiku-5-5' }, fallbacks: [] } });
  app = await startApp(held.db, { anthropicBase: upstream.base });
});

afterEach(async () => {
  await app.deps.calls.drain();
  await app.close();
});

afterAll(async () => {
  upstream.server.close();
  await held.client.close();
});

const ask = (headers: Record<string, string>, model = 'claude-sonnet-5-5'): Promise<Response> =>
  fetch(`${app.base}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${boxToken}`, ...headers },
    body: JSON.stringify({ model, max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }),
  });

async function withoutWorkerModels(fallbacks: { connection: string; model: string }[]): Promise<void> {
  await held.client.exec('TRUNCATE "model_routes"');
  await setRoute(held.db, { primary: { connection: ROUTED, model: 'claude-sonnet-5-5' }, fallbacks });
}

async function rows(): Promise<[string | null, string, number, string][]> {
  await app.deps.calls.drain();
  return (await held.db.select().from(modelCalls)).sort((a, b) => a.attempt - b.attempt || String(a.connection).localeCompare(String(b.connection))).map((r) => [r.connection, r.model, r.attempt, r.outcome]);
}

const errorOf = async (res: Response): Promise<[number, string]> => [res.status, ((await res.json()) as { error: { message: string } }).error.message];

describe('a model picked for one chat', () => {
  test('is served by an account of the route with any of its models, never tells the provider, and is recorded as usual', async () => {
    const res = await ask({ 'x-metro-model': `${PICKED}/claude-opus-5-9` });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('from claude-opus-5-9');
    await (await ask({ 'x-metro-model': `${WORKERS}/claude-sonnet-5-5` })).text();
    expect(seen).toEqual([
      { model: 'claude-opus-5-9', key: 'sk-ant-picked', picked: undefined },
      { model: 'claude-sonnet-5-5', key: 'sk-ant-workers', picked: undefined },
    ]);
    expect(await rows()).toEqual([[PICKED, 'claude-opus-5-9', 0, 'ok'], [WORKERS, 'claude-sonnet-5-5', 0, 'ok']]);
  });

  test("leaves the chat's workers on the route's worker models, and a request without the pick on the route", async () => {
    await (await ask({ 'x-metro-model': `${PICKED}/claude-opus-5-9`, 'x-claude-code-agent-id': 'a0248f42' })).text();
    await (await ask({})).text();
    expect(seen.map((s) => [s.model, s.key])).toEqual([
      ['claude-haiku-5-5', 'sk-ant-workers'],
      ['claude-sonnet-5-5', 'sk-ant-routed'],
    ]);
  });

  test('a pick that is refused answers an error naming the account and the message box, is tried again next time, and no other model answers', async () => {
    const first = await errorOf(await ask({ 'x-metro-model': `${PICKED}/${BUSY}` }));
    const again = await errorOf(await ask({ 'x-metro-model': `${PICKED}/${BUSY}` }));
    expect(first[0]).toBe(400);
    expect(first[1]).toStartWith('metro gateway: ');
    expect(first[1]).toContain('is at its limit for now. Try again later, or pick another model under the message box');
    expect(first[1]).toContain(`(${BUSY} answered 429). No other model answered in its place.`);
    expect(again).toEqual(first);
    expect(seen.map((s) => [s.model, s.key])).toEqual([[BUSY, 'sk-ant-picked'], [BUSY, 'sk-ant-picked']]);
    expect(await rows()).toEqual([[PICKED, BUSY, 0, 'rate_limited'], [PICKED, BUSY, 0, 'rate_limited']]);
  });

  test("an account of the route that cannot answer now gives the chat an error, and its workers stay on the route's worker models", async () => {
    const [status, message] = await errorOf(await ask({ 'x-metro-model': `${SIGNED_OUT}/claude-opus-5-5` }));
    expect(status).toBe(400);
    expect(message).toStartWith('metro gateway: the model picked for this chat cannot answer now (Signed out: ');
    expect(message).toEndWith('Pick another model under the message box. No other model answered in its place.');
    expect(seen).toEqual([]);
    expect((await ask({ 'x-metro-model': `${SIGNED_OUT}/claude-opus-5-5`, 'x-claude-code-agent-id': 'a0248f42' })).status).toBe(200);
    expect(seen.map((s) => [s.model, s.key])).toEqual([['claude-haiku-5-5', 'sk-ant-workers']]);
  });

  test("runs the chat's workers on the pick when the route has no worker models, follows a new pick, and goes back to the main model without one", async () => {
    await withoutWorkerModels([{ connection: PICKED, model: 'claude-opus-5-5' }]);
    await (await ask({ ...WORKER, 'x-metro-model': `${PICKED}/claude-opus-5-9` })).text();
    await (await ask({ ...WORKER, 'x-metro-model': `${PICKED}/claude-haiku-5-5` })).text();
    await (await ask(WORKER)).text();
    const key = await addKey(held.db, REMOTE, ['gateway']);
    await (await ask({ authorization: `Bearer ${key.key}`, 'x-metro-model': `${PICKED}/claude-opus-5-9` }, 'metro-workers')).text();
    expect(seen.map((s) => [s.model, s.key])).toEqual([
      ['claude-opus-5-9', 'sk-ant-picked'],
      ['claude-haiku-5-5', 'sk-ant-picked'],
      ['claude-sonnet-5-5', 'sk-ant-routed'],
      ['claude-opus-5-9', 'sk-ant-picked'],
    ]);
  });

  test('a pick that cannot answer gives a worker that follows it the same error, and no other model answers', async () => {
    await withoutWorkerModels([{ connection: PICKED, model: 'claude-opus-5-5' }, { connection: SIGNED_OUT, model: 'claude-opus-5-5' }]);
    for (const pick of [`${PICKED}/${BUSY}`, `${SIGNED_OUT}/claude-opus-5-5`]) {
      const main = await errorOf(await ask({ 'x-metro-model': pick }));
      expect(main[0]).toBe(400);
      expect(await errorOf(await ask({ ...WORKER, 'x-metro-model': pick }))).toEqual(main);
    }
    expect(seen.map((s) => s.model)).toEqual([BUSY, BUSY]);
  });

  test('a Gemini pick, which only agy can run, leaves the workers on the main model', async () => {
    await addConnection(held.db, GEMINI, 'gemini', { kind: 'gemini', accessToken: 'ya29.test', refreshToken: '1//test', expiresAt: Date.now() + 3_600_000, project: 'project-1' });
    await withoutWorkerModels([{ connection: GEMINI, model: 'gemini-4-neon-high' }]);
    const pick = { 'x-metro-model': `${GEMINI}/gemini-4-neon-high` };
    expect((await ask(pick)).status).toBe(400);
    await (await ask({ ...WORKER, ...pick })).text();
    expect(seen.map((s) => [s.model, s.key])).toEqual([['claude-sonnet-5-5', 'sk-ant-routed']]);
  });

  test('tells the session the model that answers, in the line Claude Code writes about its model', async () => {
    const send = (headers: Record<string, string>): Promise<Response> =>
      fetch(`${app.base}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${boxToken}`, ...headers },
        body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 64, system: 'Rules.\nYou are powered by the model claude-sonnet-5-5.', messages: [{ role: 'user', content: 'hi' }] }),
      });
    await (await send({ 'x-metro-model': `${PICKED}/claude-opus-5-9` })).text();
    await (await send({})).text();
    expect(told[0]).toStartWith('Rules.\nYou are powered by the model ');
    expect(told[0]).toContain('claude-opus-5-9');
    expect(told[0]).not.toContain('claude-sonnet-5-5');
    expect(told[1]).toBe('Rules.\nYou are powered by the model claude-sonnet-5-5.');
  });

  test("an account the route does not use, one of another organization, an unknown one and a malformed pick are refused with a 400 and reach no provider", async () => {
    const notOurs = "metro gateway: the model picked for this chat is not on an account this agent's Gateway route uses (the route may have changed). Pick another model under the message box.";
    for (const account of [OUTSIDE, STRANGER, 'connNowhere']) expect(await errorOf(await ask({ 'x-metro-model': `${account}/claude-opus-5-5` }))).toEqual([400, notOurs]);
    expect(await errorOf(await ask({ 'x-metro-model': `${OUTSIDE}/claude-opus-5-5`, 'x-claude-code-agent-id': 'a0248f42' }))).toEqual([400, notOurs]);
    for (const bad of ['claude-opus-5-5', `${PICKED}/`, `${PICKED}/two words`, `short/claude-opus-5-5`])
      expect(await errorOf(await ask({ 'x-metro-model': bad }))).toEqual([400, 'metro gateway: x-metro-model must name an account and a model as <account id>/<model id>.']);
    expect(seen).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  test('works the same for an access key with the Gateway scope, on the route its agent uses', async () => {
    const key = await addKey(held.db, REMOTE, ['gateway']);
    await (await ask({ authorization: `Bearer ${key.key}`, 'x-metro-model': `${PICKED}/claude-opus-5-9` }, 'metro')).text();
    await (await ask({ authorization: `Bearer ${key.key}`, 'x-metro-model': `${PICKED}/claude-opus-5-9` }, 'metro-workers')).text();
    expect(await errorOf(await ask({ authorization: `Bearer ${key.key}`, 'x-metro-model': `${OUTSIDE}/claude-opus-5-5` }, 'metro'))).toEqual([400, expect.stringContaining("not on an account this agent's Gateway route uses") as unknown as string]);
    expect(seen.map((s) => [s.model, s.key])).toEqual([['claude-opus-5-9', 'sk-ant-picked'], ['claude-haiku-5-5', 'sk-ant-workers']]);
  });
});
