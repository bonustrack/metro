import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { log } from '@metro-labs/core/log';
import type { AttemptCall } from '@metro-labs/inference/attempts';
import { holdOf } from '@metro-labs/inference/fallback';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { answerGeminiApi, type GeminiApiDeps } from '@metro-labs/inference/gemini-api';
import type { Connection, ModelSetup } from '@metro-labs/inference/model-config';
import { closeServers, listen, readingServer } from './gateway-fixture.ts';
import { geminiAccess, makeConnection } from './model-fixture.ts';

const CANARY = 'canary-agy-7c1d-never-logged';
const GEMINI = 'connGemini1';
const SECOND = 'connGemini2';
const CLAUDE = 'connClaude1';
const MODEL = 'gemini-4-neon-low';

interface Seen {
  host: 'daily' | 'prod';
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface Reply {
  status: number;
  text: string;
  type?: string;
}

const seen: Seen[] = [];
const calls: AttemptCall[] = [];
const refreshes: string[] = [];
let renewed: string | null = 'ya29.at-2';
let answer: (request: Seen) => Reply = () => ({ status: 200, text: '{}' });
let listing: () => Reply = () => ({ status: 200, text: '{}' });
let setup: ModelSetup;
let mayPick = true;
let base = '';

const EVENTS = [
  { response: { candidates: [{ content: { parts: [{ text: CANARY }] } }] }, traceId: 't-1' },
  { response: { candidates: [{ content: { parts: [{ text: '.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 7, thoughtsTokenCount: 3, cachedContentTokenCount: 100 } } },
];
const STREAM = EVENTS.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
const UNWRAPPED = EVENTS.map((event) => `data: ${JSON.stringify(event.response)}\n\n`).join('');

const AGY_BODY = `{ "contents": [{"role":"user","parts":[{"text":"${CANARY}"}]}],
  "systemInstruction": {"parts":[{"text":"agy rules"}]}, "tools": [{"functionDeclarations":[{"name":"search_web"}]}], "labels": {"a":"b"},
  "generationConfig": {"maxOutputTokens":65536,"thinkingConfig":{"includeThoughts":true,"thinkingLevel":"LOW"}} }`;

const codeAssist = (host: Seen['host']): Server =>
  readingServer((req, text, res) => {
    const request: Seen = { host, url: req.url ?? '', headers: req.headers, body: text };
    const reply = request.url.includes('fetchAvailableModels') ? listing() : answer(request);
    seen.push(request);
    res.writeHead(reply.status, { 'content-type': reply.type ?? 'application/json' }).end(reply.text);
  });

const renew = (conn: Connection): Promise<Connection | null> => {
  refreshes.push(conn.id);
  return Promise.resolve(renewed === null || conn.gemini === null ? null : { ...conn, revision: conn.revision + 1, gemini: { ...conn.gemini, accessToken: renewed } });
};

const agyHeaders = { 'content-type': 'application/json', 'user-agent': 'antigravity/1.6.1 darwin/arm64', 'x-goog-ext-525006001-bin': 'CgA=', cookie: 'c=1' };

const ask = (path: string, body = AGY_BODY, method = 'POST'): Promise<Response> =>
  fetch(`${base}/v1/gemini/${path}`, { method, headers: agyHeaders, ...(method === 'POST' ? { body } : {}) });

const stream = (): Reply => ({ status: 200, text: STREAM, type: 'text/event-stream' });
const STREAM_PATH = `${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`;

function logLines(): { logged: unknown[]; restore: () => void } {
  const logged: unknown[] = [];
  const spies = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')].map((spy) => spy.mockImplementation((...args: unknown[]) => { logged.push(args); }));
  return { logged, restore: () => { for (const spy of spies) spy.mockRestore(); } };
}

beforeAll(async () => {
  const bases = [await listen(codeAssist('daily')), await listen(codeAssist('prod'))];
  base = await listen(
    createServer((req, res) => {
      const deps: GeminiApiDeps = { setup: () => setup, onCall: (call) => calls.push(call), mayPick, gemini: { base: bases, refresh: renew } };
      answerGeminiApi(req, res, deps).catch(() => undefined);
    }),
  );
});

afterAll(closeServers);

beforeEach(() => {
  resetGatewayState();
  seen.length = 0;
  calls.length = 0;
  refreshes.length = 0;
  renewed = 'ya29.at-2';
  mayPick = true;
  answer = () => stream();
  listing = () => ({ status: 200, text: JSON.stringify({ models: { [MODEL]: {}, 'gemini-4-neon-high': {}, 'gemini-3-pro-image': {}, 'claude-x': {} } }) });
  setup = {
    primary: { connection: GEMINI, model: MODEL },
    fallbacks: [{ connection: SECOND, model: 'gemini-4-neon-high' }, { connection: CLAUDE, model: 'claude-opus-5-5' }],
    connections: [
      makeConnection('gemini', { id: GEMINI, gemini: geminiAccess() }),
      makeConnection('gemini', { id: SECOND, label: 'Second Google', gemini: geminiAccess({ accessToken: 'ya29.second' }) }),
      makeConnection('anthropic', { id: CLAUDE, apiKey: 'sk-ant' }),
    ],
    source: 'organization',
  };
});

describe("agy's Gemini API calls on gateway.metro.box", () => {
  test("the model list offers the chat's model, which may think, and the account's image models, never another text model", async () => {
    const res = await ask(`${GEMINI}/${MODEL}/v1beta/models?pageSize=1000`, '', 'GET');
    expect(res.status).toBe(200);
    const { models } = (await res.json()) as { models: Record<string, unknown>[] };
    expect(models.map((model) => model.name)).toEqual([`models/${MODEL}`, 'models/gemini-3-pro-image']);
    expect(models[0]).toMatchObject({ baseModelId: MODEL, thinking: true, supportedGenerationMethods: ['generateContent', 'streamGenerateContent'] });
    expect(models[1]?.thinking).toBeUndefined();
    expect(seen.map((request) => [request.url, request.headers.authorization])).toEqual([['/v1internal:fetchAvailableModels', 'Bearer ya29.at-1']]);
    listing = () => ({ status: 403, text: '{"error":{"message":"no"}}' });
    const alone = (await (await ask(`${GEMINI}/${MODEL}/v1beta/models`, '', 'GET')).json()) as { models: unknown[] };
    expect(alone.models).toHaveLength(1);
  });

  test("a streamed call goes to Google inside the Cloud Code envelope, agy's body byte for byte, and each event comes back unwrapped; it is one counted call", async () => {
    const { logged, restore } = logLines();
    try {
      const res = await ask(STREAM_PATH);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/event-stream');
      expect(await res.text()).toBe(UNWRAPPED);
      const [up] = seen;
      expect(up?.host).toBe('daily');
      expect(up?.url).toBe('/v1internal:streamGenerateContent?alt=sse');
      expect(up?.body).toMatch(new RegExp(`^\\{"model":"${MODEL}","project":"metro-project-1","userAgent":"antigravity","requestType":"agent","requestId":"agent-[0-9a-f-]{36}","request":`));
      expect(up?.body.endsWith(`"request":${AGY_BODY}}`)).toBe(true);
      expect(up?.headers).toMatchObject({ authorization: 'Bearer ya29.at-1', 'content-type': 'application/json', accept: 'text/event-stream' });
      expect(up?.headers.cookie).toBeUndefined();
      expect(up?.headers['x-goog-ext-525006001-bin']).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ connection: GEMINI, provider: 'gemini', model: MODEL, status: 200, outcome: 'ok', effort: 'low', tokens: { input: 20, output: 10, cacheRead: 100 } });
      expect(JSON.stringify(logged)).not.toContain(CANARY);
    } finally {
      restore();
    }
  });

  test("search_web's whole call comes back as plain JSON, and generate_image reaches the image model it names", async () => {
    answer = () => ({ status: 200, text: JSON.stringify({ response: { candidates: [{ groundingMetadata: { webSearchQueries: ['x'] } }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 2 } } }) });
    const search = await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:generateContent`, '{"tools":[{"googleSearch":{}}]}');
    expect(await search.json()).toEqual({ candidates: [{ groundingMetadata: { webSearchQueries: ['x'] } }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 2 } });
    expect(seen[0]?.url).toBe('/v1internal:generateContent');
    expect(JSON.parse(seen[0]?.body ?? '{}')).toMatchObject({ model: MODEL, request: { tools: [{ googleSearch: {} }] } });
    expect(calls.map((call) => call.tokens)).toEqual([{ input: 9, output: 2, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }]);
    await (await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-3-pro-image:generateContent`, '{"contents":[]}')).text();
    expect(JSON.parse(seen[1]?.body ?? '{}')).toMatchObject({ model: 'gemini-3-pro-image' });
    expect(calls.at(-1)?.model).toBe('gemini-3-pro-image');
  });

  test("another text model is refused with a sentence that names the chat's model, and nothing goes to Google", async () => {
    for (const asked of ['gemini-4-neon-high', 'gemini-2.5-pro', 'gemini-4']) {
      const res = await ask(`${GEMINI}/${MODEL}/v1beta/models/${asked}:streamGenerateContent?alt=sse`);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { message: string; status: string } }).error).toMatchObject({ status: 'INVALID_ARGUMENT', message: expect.stringContaining(`this chat answers with ${MODEL}`) as unknown as string });
    }
    expect(seen).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  test('a connection that is not a Gemini account of the route, a signed-out one, or a model a limited chat may not pick is refused before Google', async () => {
    expect((await ask(`${CLAUDE}/${MODEL}/v1beta/models/gemini-4-neon:generateContent`)).status).toBe(400);
    expect((await ask(`connUnknown/${MODEL}/v1beta/models/gemini-4-neon:generateContent`)).status).toBe(400);
    mayPick = false;
    expect((await ask(`${SECOND}/gemini-4-neon-high/v1beta/models/gemini-4-neon-high:generateContent`)).status).toBe(400);
    expect((await ask(`${GEMINI}/gemini-4-neon-high/v1beta/models/gemini-4-neon-high:generateContent`)).status).toBe(400);
    mayPick = true;
    Object.assign(setup.connections[0] ?? {}, { gemini: null });
    const signedOut = await ask(STREAM_PATH);
    expect(signedOut.status).toBe(400);
    expect(await signedOut.text()).toContain('Gemini is not signed in');
    expect(seen).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  test('only the list, generateContent and streamGenerateContent are served, each with its own method', async () => {
    expect((await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:countTokens`)).status).toBe(404);
    expect((await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:constructor`)).status).toBe(404);
    expect((await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:toString`)).status).toBe(404);
    expect((await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:generateContent`, '', 'GET')).status).toBe(405);
    expect((await ask(`${GEMINI}/${MODEL}/v1beta/models`, '{}')).status).toBe(405);
    expect((await ask(`not-an-id/${MODEL}/v1beta/models`, '', 'GET')).status).toBe(404);
    expect((await ask(`${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:generateContent`, '[1]')).status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  test('a refused token is renewed once and sent again, and a second refusal or a failed renewal is never a 401', async () => {
    answer = (request) => (request.headers.authorization === 'Bearer ya29.at-1' ? { status: 401, text: '{"error":{"status":"UNAUTHENTICATED"}}' } : stream());
    expect((await ask(STREAM_PATH)).status).toBe(200);
    expect(refreshes).toEqual([GEMINI]);
    answer = () => ({ status: 401, text: '{"error":{"status":"UNAUTHENTICATED"}}' });
    const again = await ask(STREAM_PATH);
    expect(again.status).toBe(403);
    expect(await again.text()).toBe('{"error":{"status":"UNAUTHENTICATED"}}');
    renewed = null;
    const failed = await ask(STREAM_PATH);
    expect(failed.status).toBe(403);
    expect(await failed.text()).toContain('sign in again');
  });

  test("a 429 tries Google's other host, is relayed as Google wrote it, and holds the model on that connection", async () => {
    const limit = '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"quota"}}';
    answer = () => ({ status: 429, text: limit });
    const res = await ask(STREAM_PATH);
    expect(res.status).toBe(429);
    expect(await res.text()).toBe(limit);
    expect(seen.map((request) => request.host)).toEqual(['daily', 'prod']);
    const conn = setup.connections[0];
    expect(conn === undefined ? null : holdOf({ connection: conn, model: MODEL })).not.toBeNull();
    expect(calls.map((call) => [call.status, call.outcome])).toEqual([[429, 'rate_limited']]);
  });

  test("a refusal logs Google's reason codes apart from its words, which gateway.metro.box keeps out of the logs", async () => {
    const warn = spyOn(log, 'warn');
    try {
      const words = 'a sentence that could echo the prompt';
      answer = () => ({ status: 429, text: JSON.stringify({ error: { message: words, status: 'RESOURCE_EXHAUSTED', details: [{ reason: 'MODEL_CAPACITY_EXHAUSTED', metadata: { model: MODEL, note: words, quota_metric: 'has spaces in it' } }, { retryDelay: '42s' }, { reason: 'not a code' }] } }) });
      expect((await ask(STREAM_PATH)).status).toBe(429);
      const logged = warn.mock.calls.map(([fields]) => fields).filter((fields): fields is Record<string, unknown> => typeof fields === 'object' && fields !== null && 'reason' in fields);
      expect(logged.map((fields) => [fields.code, fields.reason])).toEqual([['RESOURCE_EXHAUSTED', `MODEL_CAPACITY_EXHAUSTED; model=${MODEL}; retry after 42s`]]);
    } finally {
      warn.mockRestore();
    }
  });
});
