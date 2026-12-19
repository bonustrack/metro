import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import { log } from '@metro-labs/core/log';
import type { Database } from '@metro-labs/connectors/db/database';
import { modelCalls } from '@metro-labs/connectors/db/schema';
import { quietProviderText } from '@metro-labs/inference/failures';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { addBox, addConnection, addKey, addRemote, listen, PGLITE_START_MS, setRoute, startApp, testDb, type TestApp } from './helpers.ts';

const CANARY = 'canary-0b9e41-never-kept';
const BOX = 'agent000001';
const REMOTE = 'remote00001';
const CODE = 'connCodeIn1';
const OFFICIAL = 'connChatGp1';
const CHAT = 'chat0000001';
const WEEK = 7 * 86_400_000;

interface Seen {
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

const seen: Seen[] = [];
let refuse = false;

const STREAM = [
  'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
  `event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"${CANARY}"}\n\n`,
  'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","usage":{"input_tokens":100,"input_tokens_details":{"cached_tokens":60},"output_tokens":7}}}\n\n',
].join('');

function answer(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    seen.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> });
    if (refuse) {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: `bad input ${CANARY}`, code: 'invalid_prompt' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(STREAM);
  });
}

let held: { db: Database; client: PGlite };
let upstream: { server: import('node:http').Server; base: string };
let app: TestApp;
let boxToken = '';

beforeAll(async () => {
  quietProviderText();
  held = await testDb();
  upstream = await listen(answer);
}, PGLITE_START_MS);

beforeEach(async () => {
  resetGatewayState();
  await held.client.exec('TRUNCATE "model_calls", "model_routes", "model_connections", "agent_tokens", "agent_keys", "agents" CASCADE');
  seen.length = 0;
  refuse = false;
  boxToken = await addBox(held.db, BOX);
  await addRemote(held.db, REMOTE);
  await addConnection(held.db, CODE, 'codex', { kind: 'codex', method: 'code', accessToken: 'codex-at-1', refreshToken: 'codex-rt-1', expiresAt: Date.now() + WEEK, accountId: 'acct_1' }, 'gpt-6.1-sol');
  await addConnection(held.db, OFFICIAL, 'codex', { kind: 'codex', method: 'chatgpt', accessToken: 'codex-at-2', refreshToken: 'codex-rt-2', expiresAt: Date.now() + WEEK, clientId: 'app_test' }, 'gpt-6.3-astra');
  await setRoute(held.db, { primary: { connection: CODE, model: 'gpt-6.1-sol' }, fallbacks: [{ connection: OFFICIAL, model: 'gpt-6.3-astra' }] });
  app = await startApp(held.db, { codex: { base: upstream.base } });
  process.env.METRO_CODEX_REGISTRY = 'http://127.0.0.1:9/';
});

afterEach(async () => {
  delete process.env.METRO_CODEX_REGISTRY;
  await app.deps.calls.drain();
  await app.close();
});

afterAll(async () => {
  upstream.server.close();
  await held.client.close();
});

const ask = (headers: Record<string, string>, model = `${CODE}/gpt-6.1-sol`): Promise<Response> =>
  fetch(`${app.base}/v1/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'session-id': 'sess-1', 'x-codex-window-id': 'win-1', ...headers },
    body: JSON.stringify({ model, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: CANARY }] }], reasoning: { effort: 'high' }, store: false, stream: true }),
  });

async function rows(): Promise<(typeof modelCalls.$inferSelect)[]> {
  await app.deps.calls.drain();
  return held.db.select().from(modelCalls);
}

function logLines(): { logged: unknown[]; restore: () => void } {
  const logged: unknown[] = [];
  const spies = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')].map((spy) => spy.mockImplementation((...args: unknown[]) => { logged.push(args); }));
  return { logged, restore: () => { for (const spy of spies) spy.mockRestore(); } };
}

describe('POST /v1/responses on gateway.metro.box', () => {
  test("a box's Codex request goes up with the account's credential, comes back byte for byte, and is one row with its chat and cached tokens, never its content", async () => {
    const { logged, restore } = logLines();
    try {
      const res = await ask({ authorization: `Bearer ${boxToken}`, 'x-metro-chat': CHAT, 'x-forwarded-for': '10.0.0.1', 'x-forwarded-host': 'gateway.metro.box' });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(STREAM);
      const [up] = seen;
      expect(up?.body.model).toBe('gpt-6.1-sol');
      expect(up?.headers).toMatchObject({ authorization: 'Bearer codex-at-1', 'chatgpt-account-id': 'acct_1', 'session-id': 'sess-1', 'x-codex-window-id': 'win-1' });
      for (const name of ['x-metro-chat', 'x-forwarded-for', 'x-forwarded-host']) expect(up?.headers[name]).toBeUndefined();
      expect(JSON.stringify(up?.headers)).not.toContain(boxToken);
      const [row] = await rows();
      expect(row).toMatchObject({ agent: BOX, origin: 'box', chat: CHAT, lane: 'main', kind: 'main', connection: CODE, provider: 'codex', model: 'gpt-6.1-sol', outcome: 'ok', status: 200, inputTokens: 40, cacheReadTokens: 60, outputTokens: 7, effort: 'high' });
      expect(JSON.stringify(await rows())).not.toContain(CANARY);
      expect(JSON.stringify(logged)).not.toContain(CANARY);
    } finally {
      restore();
    }
  });

  test('a refusal is recorded and relayed, and its text never reaches a log line', async () => {
    refuse = true;
    const { logged, restore } = logLines();
    try {
      const res = await ask({ authorization: `Bearer ${boxToken}` });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(CANARY);
      expect((await rows()).map((r) => [r.outcome, r.status])).toEqual([['refused', 400]]);
      expect(JSON.stringify(logged)).not.toContain(CANARY);
    } finally {
      restore();
    }
  });

  test("the model picked in the body is not used when someone the chat answers may not use the gateway: the route's first model answers", async () => {
    app.deps.askersMayPick = () => Promise.resolve(false);
    await (await ask({ authorization: `Bearer ${boxToken}`, 'x-metro-chat': CHAT, 'x-metro-chat-users': 'user_01CHATPLAIN' }, `${OFFICIAL}/gpt-6.3-astra`)).text();
    app.deps.askersMayPick = () => Promise.resolve(true);
    await (await ask({ authorization: `Bearer ${boxToken}`, 'x-metro-chat': CHAT, 'x-metro-chat-users': 'user_01CHATPLAIN' }, `${OFFICIAL}/gpt-6.3-astra`)).text();
    expect(seen.map((s) => [s.headers.authorization, s.body.model, s.headers['x-metro-chat-users']])).toEqual([
      ['Bearer codex-at-1', 'gpt-6.1-sol', undefined],
      ['Bearer codex-at-2', 'gpt-6.3-astra', undefined],
    ]);
  });

  test('an access key with the gateway scope may use it like /v1/messages, and is recorded as external', async () => {
    const key = await addKey(held.db, REMOTE, ['gateway']);
    const res = await ask({ 'x-api-key': key.key });
    expect(res.status).toBe(200);
    await res.text();
    expect((await rows()).map((r) => [r.agent, r.origin, r.kind, r.outcome])).toEqual([[REMOTE, 'key', 'external', 'ok']]);
    const connectorsOnly = await addKey(held.db, REMOTE, ['connectors']);
    expect((await ask({ 'x-api-key': connectorsOnly.key })).status).toBe(401);
  });

  test('an agent with no model order gets a 503 and a no_route row', async () => {
    await held.client.exec('DELETE FROM "model_routes"');
    const res = await ask({ authorization: `Bearer ${boxToken}` }, 'gpt-6.1-sol');
    expect(res.status).toBe(503);
    await res.text();
    expect((await rows()).map((r) => [r.outcome, r.status])).toEqual([['no_route', 503]]);
  });
});
