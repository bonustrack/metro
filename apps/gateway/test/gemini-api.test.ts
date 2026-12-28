import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import { log } from '@metro-labs/core/log';
import type { Database } from '@metro-labs/connectors/db/database';
import { modelCalls } from '@metro-labs/connectors/db/schema';
import { quietProviderText } from '@metro-labs/inference/failures';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { addBox, addConnection, addKey, listen, PGLITE_START_MS, setRoute, startApp, testDb, type TestApp } from './helpers.ts';

const CANARY = 'canary-gemini-api-5e2a-never-kept';
const BOX = 'agent000001';
const GEMINI = 'connGemini1';
const MODEL = 'gemini-4-neon-low';
const CHAT = 'chat0000001';

interface Seen {
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

const seen: Seen[] = [];

const EVENTS = [
  { response: { candidates: [{ content: { parts: [{ text: CANARY }] } }] } },
  { response: { candidates: [{ content: { parts: [{ text: '.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 4, cachedContentTokenCount: 30 } } },
];

function answer(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    seen.push({ url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(EVENTS.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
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
  boxToken = await addBox(held.db, BOX);
  await addConnection(held.db, GEMINI, 'gemini', { kind: 'gemini', accessToken: 'ya29.gem-at-1', refreshToken: '1//gem-rt-1', expiresAt: Date.now() + 3_600_000, project: 'assigned-project-1' }, MODEL);
  await setRoute(held.db, { primary: { connection: GEMINI, model: MODEL }, fallbacks: [] });
  app = await startApp(held.db, { gemini: { base: upstream.base } });
});

afterEach(async () => {
  await app.deps.calls.drain();
  await app.close();
});

afterAll(async () => {
  upstream.server.close();
  await held.client.close();
});

const ask = (headers: Record<string, string>, body = JSON.stringify({ contents: [{ parts: [{ text: CANARY }] }] })): Promise<Response> =>
  fetch(`${app.base}/v1/gemini/${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

async function rows(): Promise<(typeof modelCalls.$inferSelect)[]> {
  await app.deps.calls.drain();
  return held.db.select().from(modelCalls);
}

describe('the Gemini API route on gateway.metro.box', () => {
  test("a box's agy call goes to Google with the Gemini connection's token, and is one row with its chat and tokens, never its content", async () => {
    const logged: unknown[] = [];
    const spies = [spyOn(log, 'info'), spyOn(log, 'warn')].map((spy) => spy.mockImplementation((...args: unknown[]) => { logged.push(args); }));
    try {
      const res = await ask({ authorization: `Bearer ${boxToken}`, 'x-metro-chat': CHAT, 'x-forwarded-for': '10.0.0.1' });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(CANARY);
      expect(seen.map((s) => [s.url, s.headers.authorization])).toEqual([['/v1internal:streamGenerateContent?alt=sse', 'Bearer ya29.gem-at-1']]);
      expect(JSON.parse(seen[0]?.body ?? '{}')).toMatchObject({ model: MODEL, project: 'assigned-project-1', userAgent: 'antigravity', requestType: 'agent' });
      for (const name of ['x-metro-chat', 'x-forwarded-for']) expect(seen[0]?.headers[name]).toBeUndefined();
      expect(JSON.stringify(seen)).not.toContain(boxToken);
      const recorded = await rows();
      expect(recorded).toHaveLength(1);
      expect(recorded[0]).toMatchObject({ agent: BOX, origin: 'box', chat: CHAT, lane: 'main', kind: 'main', connection: GEMINI, provider: 'gemini', model: MODEL, outcome: 'ok', status: 200, inputTokens: 20, cacheReadTokens: 30, outputTokens: 4 });
      expect(JSON.stringify(recorded)).not.toContain(CANARY);
      expect(JSON.stringify(logged)).not.toContain(CANARY);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  test('an access key, even with the gateway scope, cannot use it, and no key at all is a 401', async () => {
    const key = await addKey(held.db, BOX, ['gateway']);
    const res = await ask({ 'x-api-key': key.key });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { status: string } }).error.status).toBe('PERMISSION_DENIED');
    expect(seen).toHaveLength(0);
    expect(await rows()).toHaveLength(0);
    expect((await ask({})).status).toBe(401);
  });
});

describe('a worker of a chat on a Gemini account the agent does not route to', () => {
  const OTHER = 'connGemini2';
  const PERSON = 'user_01WORKERBOSS';
  const FOR_WORKER = { 'x-metro-chat': CHAT, 'x-metro-chat-users': PERSON, 'x-claude-code-agent-id': 'worker00001' };
  const askOther = (headers: Record<string, string>): Promise<Response> =>
    fetch(`${app.base}/v1/gemini/${OTHER}/${MODEL}/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${boxToken}`, ...headers }, body: '{"contents":[]}' });
  let mayPick = true;

  beforeEach(async () => {
    mayPick = true;
    await addConnection(held.db, OTHER, 'gemini', { kind: 'gemini', accessToken: 'ya29.gem-at-2', refreshToken: '1//gem-rt-2', expiresAt: Date.now() + 3_600_000, project: 'assigned-project-2' }, MODEL);
    app.deps.askersMayPick = () => Promise.resolve(mayPick);
  });

  test('gets that account when its person may choose models, and its call is kept with the worker', async () => {
    const res = await askOther(FOR_WORKER);
    expect(res.status).toBe(200);
    await res.text();
    expect(seen.map((s) => s.headers.authorization)).toEqual(['Bearer ya29.gem-at-2']);
    expect((await rows())[0]).toMatchObject({ chat: CHAT, worker: 'worker00001', connection: OTHER, provider: 'gemini' });
  });

  test('gets nothing for a chat that is no worker, or a person who may not choose', async () => {
    const { 'x-claude-code-agent-id': _, ...chatOnly } = FOR_WORKER;
    expect((await askOther(chatOnly)).status).toBe(400);
    mayPick = false;
    expect((await askOther(FOR_WORKER)).status).toBe(400);
    expect(seen).toHaveLength(0);
  });
});
