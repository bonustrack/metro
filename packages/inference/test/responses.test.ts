import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { log } from '@metro-labs/core/log';
import type { AttemptCall } from '@metro-labs/inference/attempts';
import { holdOf } from '@metro-labs/inference/fallback';
import { resetGatewayState, type GatewayDeps } from '@metro-labs/inference/gateway';
import type { Connection, ModelSetup } from '@metro-labs/inference/model-config';
import { closeServers, startGateway } from './gateway-fixture.ts';
import { codexAccess, makeConnection } from './model-fixture.ts';

type Body = Record<string, unknown>;

interface Asked {
  url: string;
  headers: Record<string, string>;
  body: Body;
}

const CODE = 'codexCode01';
const OFFICIAL = 'codexChat01';
const CLAUDE = 'claudeKey01';
const CANARY = 'canary-7f3a-never-logged';

const completed = (usage: Body = { input_tokens: 100, input_tokens_details: { cached_tokens: 60 }, output_tokens: 7 }): string =>
  `event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { id: 'resp_1', usage } })}\n\n`;

const STREAM = [
  'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
  ': still thinking\n\n',
  `event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"${CANARY.slice(0, 9)}`,
  `${CANARY.slice(9)}"}\n\n`,
  completed(),
];

const CODEX_HEADERS: Record<string, string> = {
  accept: 'text/event-stream',
  originator: 'codex_app_server',
  'session-id': 'sess-1',
  'thread-id': 'thread-1',
  'user-agent': 'codex_app_server/0.177.1 (Ubuntu 24.04; x86_64)',
  'x-client-request-id': 'req-1',
  'x-codex-turn-metadata': '{"turn_id":"t1"}',
  'x-codex-window-id': 'win-1',
};

const CODEX_BODY: Body = {
  client_metadata: { installation: 'inst-1' },
  include: ['reasoning.encrypted_content'],
  input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: CANARY }] }],
  model: `${CODE}/gpt-6.2-new`,
  parallel_tool_calls: true,
  prompt_cache_key: 'conv-1',
  reasoning: { effort: 'high', summary: 'auto' },
  store: false,
  stream: true,
  tool_choice: 'auto',
  tools: [{ type: 'function', name: 'shell', parameters: { type: 'object' } }],
};

const asked: Asked[] = [];
const calls: AttemptCall[] = [];
let refreshes = 0;
let setup: ModelSetup;
let base = '';
let answer: (call: Asked) => Response;

const streamOf = (chunks: string[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });

const streamed = (chunks = STREAM): Response => new Response(streamOf(chunks), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const AS_CHATGPT_LABELS_IT = { 'content-type': 'text/plain; charset=utf-8' };

const lingering = (chunks: string[]): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        setTimeout(() => {
          controller.close();
        }, 100);
      },
    }),
    { status: 200, headers: AS_CHATGPT_LABELS_IT },
  );

const refusal = (status: number, error: Body): Response => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
  const call = { url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body)) as Body };
  asked.push(call);
  return answer(call);
}) as typeof fetch;

const renewed = (conn: Connection): Connection => ({ ...conn, codex: codexAccess({ method: 'code', accessToken: 'at-new', accountId: 'acct_1' }) });

const ask = (body: Body, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${base}/gateway/v1/responses`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-metro-key': 'mk_ok', ...CODEX_HEADERS, ...headers }, body: JSON.stringify(body) });

async function hangUpAfter(marker: string): Promise<void> {
  const control = new AbortController();
  const res = await fetch(`${base}/gateway/v1/responses`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-metro-key': 'mk_ok', ...CODEX_HEADERS }, body: JSON.stringify(CODEX_BODY), signal: control.signal });
  const reader = res.body?.getReader();
  if (reader === undefined) throw new Error('no stream came back');
  const decoder = new TextDecoder();
  let seen = '';
  while (!seen.includes(marker)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`the stream ended before ${marker}`);
    seen += decoder.decode(value, { stream: true });
  }
  control.abort();
  for (let tries = 0; tries < 100 && calls.length === 0; tries += 1) await Bun.sleep(20);
}

const routeOf = (id: string, model: string): { connection: Connection; model: string } => {
  const connection = setup.connections.find((c) => c.id === id);
  if (connection === undefined) throw new Error(`no connection ${id}`);
  return { connection, model };
};

beforeAll(async () => {
  process.env.METRO_CODEX_REGISTRY = 'http://127.0.0.1:9/';
  const deps: GatewayDeps = {
    setup: () => setup,
    identify: (key) => key === 'mk_ok',
    onCall: (call) => calls.push(call),
    codex: {
      fetchImpl,
      refresh: (conn) => {
        refreshes += 1;
        return Promise.resolve(renewed(conn));
      },
    },
  };
  base = await startGateway(deps);
});

afterAll(() => {
  delete process.env.METRO_CODEX_REGISTRY;
  closeServers();
});

beforeEach(() => {
  resetGatewayState();
  asked.length = 0;
  calls.length = 0;
  refreshes = 0;
  answer = () => streamed();
  setup = {
    primary: { connection: CODE, model: 'gpt-6.1-sol' },
    fallbacks: [{ connection: OFFICIAL, model: 'gpt-6.3-astra' }],
    connections: [
      makeConnection('codex', { id: CODE, label: 'ChatGPT by code', codex: codexAccess({ method: 'code', accessToken: 'at-code', accountId: 'acct_1' }) }),
      makeConnection('codex', { id: OFFICIAL, label: 'ChatGPT', codex: codexAccess({ method: 'chatgpt', accessToken: 'at-chat' }) }),
      makeConnection('anthropic', { id: CLAUDE, label: 'Claude', apiKey: 'sk-ant-1' }),
    ],
    source: 'organization',
  };
});

describe("Codex's own Responses requests", () => {
  test('a code sign-in connection: the ChatGPT backend with the account, Codex headers and body as sent but the model, and the stream byte for byte', async () => {
    const res = await ask(CODEX_BODY, { authorization: 'Bearer forged', cookie: 'c=1', 'x-api-key': 'k', 'x-metro-chat': 'chat0000001' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(await res.text()).toBe(STREAM.join(''));
    const [up] = asked;
    expect(up?.url).toBe('https://chatgpt.com/backend-api/codex/responses');
    expect(up?.body).toEqual({ ...CODEX_BODY, model: 'gpt-6.2-new' });
    expect(Object.keys(up?.body ?? {})).toEqual(Object.keys(CODEX_BODY));
    expect(up?.headers).toMatchObject({ ...CODEX_HEADERS, authorization: 'Bearer at-code', 'chatgpt-account-id': 'acct_1', 'openai-beta': 'responses=experimental' });
    for (const name of ['cookie', 'x-api-key', 'x-metro-key', 'x-metro-chat']) expect(up?.headers[name]).toBeUndefined();
    expect(calls).toEqual([expect.objectContaining({ connection: CODE, provider: 'codex', model: 'gpt-6.2-new', lane: 'main', kind: 'main', attempt: 0, status: 200, outcome: 'ok', effort: 'high' })]);
    expect(calls[0]?.tokens).toEqual({ input: 40, output: 7, cacheRead: 60, cacheWrite5m: 0, cacheWrite1h: 0 });
  });

  test('ChatGPT labels its stream text/plain: it still reaches Codex byte for byte, and its usage is counted', async () => {
    answer = () => new Response(streamOf(STREAM), { status: 200, headers: AS_CHATGPT_LABELS_IT });
    const res = await ask(CODEX_BODY, { 'x-metro-chat': 'chat0000001' });
    expect(res.headers.get('content-type')).toBe(AS_CHATGPT_LABELS_IT['content-type']);
    expect(await res.text()).toBe(STREAM.join(''));
    expect(calls.map((call) => [call.outcome, call.tokens])).toEqual([['ok', { input: 40, output: 7, cacheRead: 60, cacheWrite5m: 0, cacheWrite1h: 0 }]]);
  });

  test('Codex hanging up once the response completed, before ChatGPT closed, is still an answered call with its usage', async () => {
    answer = () => lingering(STREAM);
    await hangUpAfter('response.completed');
    expect(calls.map((call) => [call.outcome, call.tokens])).toEqual([['ok', { input: 40, output: 7, cacheRead: 60, cacheWrite5m: 0, cacheWrite1h: 0 }]]);
  });

  test('a Continue with ChatGPT connection: api.openai.com with only a bearer, no Codex identity, and the prompt cache asked for', async () => {
    expect((await ask({ ...CODEX_BODY, model: `${OFFICIAL}/gpt-6.3-astra` })).status).toBe(200);
    const [up] = asked;
    expect(up?.url).toBe('https://api.openai.com/v1/responses');
    expect(up?.headers.authorization).toBe('Bearer at-chat');
    for (const name of ['originator', 'user-agent', 'chatgpt-account-id', 'openai-beta']) expect(up?.headers[name]).toBeUndefined();
    expect(up?.headers['x-codex-window-id']).toBe('win-1');
    expect(up?.body).toEqual({ ...CODEX_BODY, model: 'gpt-6.3-astra', prompt_cache_options: { mode: 'implicit', ttl: '12h' } });
  });

  test('when OpenAI refuses a field Codex sends on that route, it goes again without it, and that connection stops sending it', async () => {
    answer = (call) => (call.body.client_metadata === undefined ? streamed() : refusal(400, { message: "Unknown parameter: 'client_metadata'.", type: 'invalid_request_error', param: 'client_metadata', code: 'unknown_parameter' }));
    const body = { ...CODEX_BODY, model: `${OFFICIAL}/gpt-6.3-astra` };
    expect(await (await ask(body)).text()).toBe(STREAM.join(''));
    expect(await (await ask(body)).text()).toBe(STREAM.join(''));
    expect(asked.map((call) => call.body.client_metadata === undefined)).toEqual([false, true, true]);
  });

  test('a body that names no account takes x-metro-model, then the first model of the route', async () => {
    await (await ask({ ...CODEX_BODY, model: 'gpt-5' }, { 'x-metro-model': `${OFFICIAL}/gpt-6.3-astra` })).text();
    await (await ask({ ...CODEX_BODY, model: 'gpt-5' })).text();
    expect(asked.map((call) => [call.url, call.body.model, call.headers['x-metro-model']])).toEqual([
      ['https://api.openai.com/v1/responses', 'gpt-6.3-astra', undefined],
      ['https://chatgpt.com/backend-api/codex/responses', 'gpt-6.1-sol', undefined],
    ]);
  });

  test('a model that does not run in Codex, or an account the route does not use, is a 400 and nothing goes up', async () => {
    const claude = await ask({ ...CODEX_BODY, model: `${CLAUDE}/claude-opus-5-5` });
    expect(claude.status).toBe(400);
    expect(await claude.json()).toMatchObject({ error: { type: 'invalid_request_error', message: expect.stringContaining('does not run in Codex') } });
    expect((await ask({ ...CODEX_BODY, model: 'otherConn01/gpt-6.1-sol' })).status).toBe(400);
    setup.primary = { connection: CLAUDE, model: 'claude-opus-5-5' };
    expect((await ask({ ...CODEX_BODY, model: 'gpt-5' })).status).toBe(400);
    expect(asked).toEqual([]);
    expect(calls).toEqual([]);
  });

  test('a refused sign-in is renewed once and the request goes again with the new token; a second refusal is a 403', async () => {
    answer = (call) => (call.headers.authorization === 'Bearer at-new' ? streamed() : refusal(401, { message: 'expired', code: 'token_expired' }));
    expect(await (await ask(CODEX_BODY)).text()).toBe(STREAM.join(''));
    expect(asked.map((call) => call.headers.authorization)).toEqual(['Bearer at-code', 'Bearer at-new']);
    expect(refreshes).toBe(1);
    answer = () => refusal(401, { message: 'expired', code: 'token_expired' });
    expect((await ask(CODEX_BODY)).status).toBe(403);
    expect(refreshes).toBe(2);
  });

  test("a used-up plan holds that model until its reset, and the chat gets Metro's sentence instead of a retry", async () => {
    answer = () => refusal(429, { type: 'usage_limit_reached', message: 'The usage limit has been reached', resets_in_seconds: 3600 });
    const res = await ask(CODEX_BODY);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { type: 'invalid_request_error', message: expect.stringContaining('No other model answered in its place.') } });
    expect(calls.map((call) => [call.status, call.outcome])).toEqual([[429, 'rate_limited']]);
    expect(holdOf(routeOf(CODE, 'gpt-6.2-new'))?.reason).toBe('over its limit');
  });

  test('a plan used up in the middle of the stream holds the model too, and the stream still arrives as it came', async () => {
    const failed = 'event: response.failed\ndata: {"type":"response.failed","response":{"error":{"code":"usage_limit_reached","message":"limit"}}}\n\n';
    answer = () => streamed([STREAM[0] ?? '', failed]);
    expect(await (await ask(CODEX_BODY)).text()).toBe(`${STREAM[0] ?? ''}${failed}`);
    expect(holdOf(routeOf(CODE, 'gpt-6.2-new'))?.reason).toBe('over its limit');
  });

  test('another refusal reaches Codex as OpenAI wrote it', async () => {
    answer = () => refusal(400, { message: 'Your input exceeds the context window of this model.', code: 'context_length_exceeded' });
    const res = await ask(CODEX_BODY);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { message: 'Your input exceeds the context window of this model.', code: 'context_length_exceeded' } });
  });

  test('a cut stream is passed on as it came with nothing of Metro added, logged once, and the prompt and answer reach no log line', async () => {
    const logged: unknown[] = [];
    const spies = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')].map((spy) => spy.mockImplementation((...args: unknown[]) => { logged.push(args); }));
    try {
      const cut = STREAM.slice(0, 4);
      answer = () => streamed(cut);
      expect(await (await ask(CODEX_BODY)).text()).toBe(cut.join(''));
      expect(calls.map((call) => call.outcome)).toEqual(['provider_error']);
      expect(JSON.stringify(logged)).toContain('stream_cut');
      expect(JSON.stringify(logged)).not.toContain(CANARY);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
