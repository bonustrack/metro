import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { log } from '@metro-labs/core/log';
import { modelUsageStore } from '@metro-labs/connectors/db/model-call-stats';
import { modelCalls } from '@metro-labs/connectors/db/schema';
import { quietProviderText } from '@metro-labs/inference/failures';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { modelUsage } from '../../api/src/models/usage.ts';
import type { LiveModelUse } from '../../daemon/src/chat/live.ts';
import { PrivateUsage } from '../../daemon/src/gateway/private-usage.ts';
import { handleGatewayRelay, type RelayDeps } from '../../daemon/src/gateway/relay.ts';
import { ALICE, ALICE_ID, only, rig, tick, until, type Rig } from '../../daemon/test/chat-rig.ts';
import { serve, serveApi, type Served } from '../../daemon/test/serve.ts';
import { addBox, addConnection, addKey, addRemote, OWNER, PGLITE_START_MS, setRoute, startApp, testDb, type TestApp } from './helpers.ts';

const MARKER = 'marker-7f3a19c4-never-kept';
const CHAT = 'chatPrivat1';
const OPEN_CHAT = 'chat0000001';
const REPLY = 'msg00000001';
const WORKER = 'a03b6204f4db19114';
const ABOVE = 'a7eadd6a13e2d0e75';
const BOX = 'agent000001';
const KEY = `mrk_${'R'.repeat(43)}`;
const CLAUDE = 'conn0000001';
const CODEX = 'conn0000002';
const GEMINI = 'conn0000003';
const SONNET = 'claude-sonnet-5-5';
const GPT = 'gpt-6.1-sol';
const FLASH = 'gemini-4-neon-low';

const event = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`;

const CLAUDE_STREAM = [
  'event: message_start\n',
  event({ type: 'message_start', message: { usage: { input_tokens: 12, cache_read_input_tokens: 4000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 }, output_tokens: 1 } } }),
  'event: content_block_delta\n',
  event({ type: 'content_block_delta', delta: { type: 'text_delta', text: MARKER } }),
  'event: message_delta\n',
  event({ type: 'message_delta', usage: { output_tokens: 42 } }),
  'event: message_stop\n',
  event({ type: 'message_stop' }),
].join('');
const CODEX_STREAM = [
  event({ type: 'response.output_text.delta', delta: MARKER }),
  event({ type: 'response.completed', response: { id: 'resp_1', usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 60 }, output_tokens: 7 } } }),
].join('');
const GEMINI_STREAM = event({ response: { candidates: [{ content: { parts: [{ text: MARKER }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 4, cachedContentTokenCount: 30 } } });

let refusal: number | null = null;

function provider(req: IncomingMessage, res: ServerResponse): void {
  req.resume();
  req.on('end', () => {
    if (refusal !== null && req.url?.startsWith('/v1/messages') === true) {
      res.writeHead(refusal, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `not allowed: ${MARKER}` } }));
      return;
    }
    const stream = req.url === '/responses' ? CODEX_STREAM : req.url?.startsWith('/v1internal') === true ? GEMINI_STREAM : CLAUDE_STREAM;
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(stream);
  });
}

let held: Awaited<ReturnType<typeof testDb>>;
let upstream: Served;
let gateway: TestApp;
let boxToken = '';

beforeAll(async () => {
  quietProviderText();
  held = await testDb();
  upstream = await serve(provider);
  boxToken = await addBox(held.db, BOX);
  await addConnection(held.db, CLAUDE, 'anthropic', { kind: 'key', apiKey: 'standin-claude' });
  await addConnection(held.db, CODEX, 'codex', { kind: 'codex', method: 'chatgpt', accessToken: 'standin', refreshToken: 'standin', expiresAt: Date.now() + 7 * 86_400_000, clientId: 'app_test' }, GPT);
  await addConnection(held.db, GEMINI, 'gemini', { kind: 'gemini', accessToken: 'standin', refreshToken: 'standin', expiresAt: Date.now() + 3_600_000, project: 'project-1' }, FLASH);
  await setRoute(held.db, { primary: { connection: CLAUDE, model: SONNET }, fallbacks: [{ connection: CODEX, model: GPT }, { connection: GEMINI, model: FLASH }] });
  gateway = await startApp(held.db, { anthropicBase: upstream.base, codex: { base: upstream.base }, gemini: { base: upstream.base } });
  gateway.deps.askersMayPick = () => Promise.resolve(true);
}, PGLITE_START_MS);

beforeEach(async () => {
  resetGatewayState();
  refusal = null;
  await gateway.deps.calls.drain();
  await held.client.exec('TRUNCATE "model_calls"');
});

afterAll(async () => {
  await gateway.close();
  await upstream.close();
  await held.close();
});

interface Box extends Rig {
  base: string;
  lines: unknown[];
}

async function withBox(run: (box: Box) => Promise<void>, over: Partial<RelayDeps> = {}): Promise<void> {
  const lines: unknown[] = [];
  const spies = (['info', 'warn', 'debug', 'error'] as const).map((level) => spyOn(log, level).mockImplementation((...args: unknown[]) => { lines.push(args); }));
  const made = rig();
  const token = (): string => boxToken;
  const usage = new PrivateUsage({ url: gateway.base, token, spent: made.turns.privateSpent, firstMs: 10, againMs: 10 });
  const deps: RelayDeps = { url: gateway.base, identify: (key) => key === KEY, token, reregister: () => undefined, chatAskers: made.turns.askersOf, privateChat: made.turns.isEphemeral, usage, ...over };
  const relay = await serveApi((req, res) => handleGatewayRelay(req, res, deps));
  try {
    await run({ ...made, base: relay.base, lines });
  } finally {
    await relay.close();
    rmSync(made.dir, { recursive: true, force: true });
    for (const spy of spies) spy.mockRestore();
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<string> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, 'x-metro-key': KEY, ...headers }, body: JSON.stringify(body) });
  return res.text();
}

const fromClaude = (box: Box, chat: string, headers: Record<string, string> = {}): Promise<string> =>
  post(`${box.base}/gateway/v1/messages`, { 'anthropic-version': '2023-06-01', 'x-metro-chat': chat, ...headers }, { model: SONNET, max_tokens: 64, stream: true, messages: [{ role: 'user', content: MARKER }] });

const fromCodex = (box: Box): Promise<string> =>
  post(`${box.base}/gateway/v1/responses`, { 'x-metro-chat': CHAT }, { model: `${CODEX}/${GPT}`, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: MARKER }] }], stream: true });

const fromAgy = (box: Box): Promise<string> =>
  post(`${box.base}/gateway/gemini/${CHAT}/${GEMINI}/${FLASH}/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`, {}, { contents: [{ parts: [{ text: MARKER }] }] });

const start = (box: Rig, chat = CHAT): void => {
  box.turns.start({ id: REPLY, chat, author: ALICE_ID, prompt: MARKER, from: ALICE, ...(chat === CHAT ? { ephemeral: true } : {}) });
};

async function recorded(): Promise<(typeof modelCalls.$inferSelect)[]> {
  await gateway.deps.calls.drain();
  return held.db.select().from(modelCalls);
}

async function everyStoredRow(): Promise<string> {
  const { rows } = await held.client.query<{ name: string }>("SELECT quote_ident(table_name) AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
  expect(rows.map((row) => row.name)).toContain('model_calls');
  const all: unknown[] = [];
  for (const { name } of rows) all.push((await held.client.query(`SELECT * FROM ${name}`)).rows);
  return JSON.stringify(all);
}

const live = async (box: Rig, chat = CHAT): Promise<LiveModelUse[] | undefined> => (await box.turns.watchLive(chat, -1, 0)).models;

async function counted(box: Rig, calls: number): Promise<LiveModelUse[]> {
  for (let tries = 0; tries < 200; tries += 1) {
    const models = (await live(box)) ?? [];
    if (models.reduce((sum, one) => sum + one.calls, 0) === calls) return models;
    await tick(10);
  }
  throw new Error('the live view never counted every call');
}

describe('the usage of a private chat', () => {
  test('is stored and counted for every runtime and worker, and shown while the chat is open; its words, id and workers are in no row or log line', async () => {
    await withBox(async (box) => {
      start(box);
      const child = only(box.children);
      child.say({ t: 'session', id: '11111111-1111-4111-8111-111111111111' });
      child.say({ t: 'title', title: MARKER });
      child.say({ t: 'workers', workers: [{ id: 'toolu_w1', worker: WORKER, now: MARKER }] });
      child.say({ t: 'part', r: REPLY, n: 0, part: { type: 'text', text: MARKER } });
      expect(await fromClaude(box, CHAT)).toContain(MARKER);
      expect(await fromClaude(box, CHAT)).toContain(MARKER);
      expect(await fromClaude(box, CHAT, { 'x-claude-code-agent-id': WORKER, 'x-claude-code-parent-agent-id': ABOVE })).toContain(MARKER);
      expect(await fromCodex(box)).toContain(MARKER);
      expect(await fromAgy(box)).toContain(MARKER);
      child.say({ t: 'done', r: REPLY, state: 'done', error: null });

      const rows = await recorded();
      const claude = { owner: OWNER, agent: BOX, agentName: 'Lisa', userId: null, token: null, origin: 'box', connection: CLAUDE, provider: 'anthropic', model: SONNET, outcome: 'ok', status: 200, inputTokens: 12, outputTokens: 42, cacheReadTokens: 4000, cacheWrite5mTokens: 100, cacheWrite1hTokens: 200, chat: null, worker: null, parent: null };
      expect(rows).toHaveLength(5);
      const of = (provider: string): typeof rows => rows.filter((row) => row.provider === provider);
      expect(of('anthropic')).toEqual(['main', 'main', 'subagent'].map((kind) => expect.objectContaining({ ...claude, kind })));
      expect(of('codex')).toEqual([expect.objectContaining({ connection: CODEX, model: GPT, inputTokens: 40, cacheReadTokens: 60, outputTokens: 7, chat: null })]);
      expect(of('gemini')).toEqual([expect.objectContaining({ connection: GEMINI, model: FLASH, inputTokens: 20, cacheReadTokens: 30, outputTokens: 4, chat: null })]);

      const usage = await modelUsage(modelUsageStore(() => held.db), OWNER, new URLSearchParams({ range: '24h', agent: BOX }), Date.now());
      const micros = rows.reduce((sum, row) => sum + (row.costMicros ?? 0), 0);
      expect(micros).toBeGreaterThan(0);
      expect(usage.totals).toMatchObject({ calls: 5, spendMicros: micros });

      const cost = of('anthropic')[0]?.costMicros ?? 0;
      expect(await counted(box, 5)).toEqual(expect.arrayContaining([
        { worker: null, parent: null, provider: 'anthropic', model: SONNET, calls: 2, tokens: 2 * 4354, micros: 2 * cost },
        { worker: WORKER, parent: ABOVE, provider: 'anthropic', model: SONNET, calls: 1, tokens: 4354, micros: cost },
        expect.objectContaining({ worker: null, provider: 'codex', model: GPT, calls: 1, tokens: 107 }),
        expect.objectContaining({ worker: null, provider: 'gemini', model: FLASH, calls: 1, tokens: 54 }),
      ]));

      const kept = `${await everyStoredRow()}${JSON.stringify(box.lines)}`;
      expect(kept).toContain(SONNET);
      for (const secret of [MARKER, CHAT, WORKER, ABOVE, REPLY]) expect(kept).not.toContain(secret);

      box.turns.closeEphemeral(CHAT);
      child.exit(0);
      await until(() => box.turns.liveCount() === 0);
      expect(await live(box)).toBeUndefined();
      expect(await recorded()).toHaveLength(5);
    });
  });

  test('a refused request is counted as failed, and what the provider said reaches the chat but no row or log line', async () => {
    refusal = 400;
    await withBox(async (box) => {
      start(box);
      expect(await fromClaude(box, CHAT)).toContain(MARKER);
      expect((await recorded()).map((row) => [row.outcome, row.status, row.chat])).toEqual([['refused', 400, null]]);
      const kept = `${await everyStoredRow()}${JSON.stringify(box.lines)}`;
      for (const secret of [MARKER, CHAT]) expect(kept).not.toContain(secret);
      expect(await live(box)).toBeUndefined();
    });
  });

  test('a chat that is kept reads its models from metro.box as before, and nothing is counted on the box', async () => {
    const noted: string[] = [];
    const spy = spyOn(PrivateUsage.prototype, 'note').mockImplementation((chat) => { noted.push(chat); });
    try {
      await withBox(async (box) => {
        start(box, OPEN_CHAT);
        await fromClaude(box, OPEN_CHAT, { 'x-claude-code-agent-id': WORKER });
        expect((await recorded()).map((row) => [row.chat, row.worker])).toEqual([[OPEN_CHAT, WORKER]]);
        box.turns.privateSpent(OPEN_CHAT, { worker: null, parent: null, provider: 'anthropic', model: SONNET, calls: 1, tokens: 1, micros: 1 });
        expect(await live(box, OPEN_CHAT)).toBeUndefined();
      });
      expect(noted).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test('an older gateway that names no row leaves the live view as it was', async () => {
    const asked: string[] = [];
    const old = (url: string, init: RequestInit): Promise<Response> => {
      asked.push(url);
      return fetch(url, init).then((res) => {
        const headers = new Headers(res.headers);
        headers.delete('x-metro-call');
        return new Response(res.body, { status: res.status, headers });
      });
    };
    await withBox(async (box) => {
      start(box);
      expect(await fromClaude(box, CHAT)).toContain(MARKER);
      expect(await recorded()).toHaveLength(1);
      await tick(40);
      expect(await live(box)).toBeUndefined();
      expect(asked).toHaveLength(1);
    }, { fetch: old });
  });
});

describe('reading a call back from the gateway', () => {
  const ask = (headers: Record<string, string>, model = SONNET): Promise<Response> =>
    fetch(`${gateway.base}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${boxToken}`, ...headers }, body: JSON.stringify({ model, max_tokens: 64, stream: true, messages: [{ role: 'user', content: MARKER }] }) });
  const read = async (token: string, ids: unknown): Promise<{ status: number; calls?: unknown }> => {
    const res = await fetch(`${gateway.base}/v1/calls`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ ids }) });
    return { status: res.status, ...((await res.json()) as { calls?: unknown }) };
  };

  test('a call with no chat names its row, and after a fallback the one that answered', async () => {
    const first = await ask({});
    await first.text();
    refusal = 429;
    const second = await ask({});
    await second.text();
    const rows = await recorded();
    expect(rows.map((row) => [row.provider, row.outcome]).sort()).toEqual([['anthropic', 'ok'], ['anthropic', 'rate_limited'], ['codex', 'ok']]);
    expect(first.headers.get('x-metro-call')).toBe(rows.find((row) => row.provider === 'anthropic' && row.outcome === 'ok')?.id ?? '');
    expect(second.headers.get('x-metro-call')).toBe(rows.find((row) => row.provider === 'codex')?.id ?? '');
  });

  test('only the agent that made it reads it, never one of a kept chat, and an access key reads none', async () => {
    await addRemote(held.db, 'remote00001');
    const key = await addKey(held.db, 'remote00001', ['gateway']);
    const other = await addBox(held.db, 'agent000002');
    const free = await ask({});
    await free.text();
    const inChat = await ask({ 'x-metro-chat': OPEN_CHAT });
    await inChat.text();
    expect(inChat.headers.get('x-metro-call')).toBeNull();
    const byKey = await ask({ authorization: `Bearer ${key.key}` }, 'metro');
    await byKey.text();
    expect(byKey.headers.get('x-metro-call')).toBeNull();
    const id = free.headers.get('x-metro-call');
    const ids = [...(await recorded()).map((row) => row.id), 'not an id', 7];
    expect(ids).toHaveLength(5);
    expect(await read(boxToken, ids)).toEqual({ status: 200, calls: [{ id, outcome: 'ok', provider: 'anthropic', model: SONNET, tokens: 4354, costMicros: expect.any(Number) }] });
    expect(await read(other, ids)).toEqual({ status: 200, calls: [] });
    expect(await read(boxToken, 'all')).toEqual({ status: 200, calls: [] });
    expect((await read(key.key, ids)).status).toBe(403);
    expect((await fetch(`${gateway.base}/v1/calls`, { headers: { authorization: `Bearer ${boxToken}` } })).status).toBe(403);
  });
});
