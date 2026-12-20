import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { log } from '@metro-labs/core/log';
import { resetGatewayState, type GatewayDeps } from '@metro-labs/inference/gateway';
import type { Connection, ModelSetup } from '@metro-labs/inference/model-config';
import { askGateway, closeServers, listen, readingServer, startGateway } from './gateway-fixture.ts';
import { connectionId, geminiAccess, makeConnection } from './model-fixture.ts';

type Body = Record<string, unknown>;

interface Seen {
  host: 'daily' | 'prod';
  url: string;
  headers: IncomingHttpHeaders;
  body: Body;
}

interface Reply {
  status: number;
  text: string;
  type?: string;
}

const seen: Seen[] = [];
const refreshes: string[] = [];
let bases: string[] = [];
let base = '';
let answer: (request: Seen) => Reply = () => ({ status: 200, text: '' });
let setup: ModelSetup;

const frame = (response: Body, end = '\n\n'): string => `data: ${JSON.stringify({ response })}${end}`;

const stream = (end = '\n\n'): string =>
  frame({ candidates: [{ content: { parts: [{ text: 'Hel' }] } }] }, end) +
  frame({ candidates: [{ content: { parts: [{ text: 'lo' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 2, cachedContentTokenCount: 4 } }, end);

const ok = (end?: string): Reply => ({ status: 200, text: stream(end), type: 'text/event-stream' });

const refusal = (status: number, error: Body): Reply => ({ status, text: JSON.stringify({ error }) });

const codeAssist = (host: Seen['host']): Server =>
  readingServer((req, text, res) => {
    const request: Seen = { host, url: req.url ?? '', headers: req.headers, body: JSON.parse(text) as Body };
    seen.push(request);
    const reply = answer(request);
    res.writeHead(reply.status, { 'content-type': reply.type ?? 'application/json' }).end(reply.text);
  });

const renew = (conn: Connection): Promise<Connection | null> => {
  refreshes.push(conn.id);
  return Promise.resolve(conn.gemini === null ? null : { ...conn, revision: conn.revision + 1, gemini: { ...conn.gemini, accessToken: 'ya29.at-2' } });
};

async function ask(body: Body = {}): Promise<{ status: number; text: string }> {
  const res = await askGateway(base, { model: 'gemini:gemini-3-pro', max_tokens: 1000, stream: true, system: 'Be brief.', messages: [{ role: 'user', content: 'Hello' }], ...body }, { 'x-claude-code-session-id': 'sess-1' });
  return { status: res.status, text: await res.text() };
}

beforeAll(async () => {
  bases = [await listen(codeAssist('daily')), await listen(codeAssist('prod'))];
  const deps: GatewayDeps = { setup: () => setup, identify: (key) => key === 'mk_ok', gemini: { base: bases, refresh: renew } };
  base = await startGateway(deps);
});

afterAll(closeServers);

beforeEach(() => {
  resetGatewayState();
  seen.length = 0;
  refreshes.length = 0;
  answer = () => ok();
  setup = {
    primary: { connection: connectionId('gemini'), model: 'gemini-3-pro' },
    fallbacks: [],
    connections: [makeConnection('gemini', { gemini: geminiAccess() }), makeConnection('openrouter', { apiKey: 'or-key' })],
    source: 'organization',
  };
});

describe('the Gemini route', () => {
  test('a request goes to Code Assist in its envelope with the Antigravity headers and the route effort, and the stream comes back as Anthropic frames', async () => {
    const { status, text } = await ask({ tools: [{ name: 'Read', input_schema: { type: 'object', additionalProperties: false } }], output_config: { effort: 'max' }, thinking: { type: 'adaptive' } });
    expect(status).toBe(200);
    expect(text).toContain('"text_delta","text":"Hel"');
    expect(text).toContain('"stop_reason":"end_turn"');
    expect(text).toContain('"usage":{"input_tokens":8,"output_tokens":2,"cache_read_input_tokens":4}');
    expect(seen).toHaveLength(1);
    const sent = seen[0];
    expect(sent?.host).toBe('daily');
    expect(sent?.url).toBe('/v1internal:streamGenerateContent?alt=sse');
    expect(sent?.headers).toMatchObject({ authorization: 'Bearer ya29.at-1', accept: 'text/event-stream' });
    expect(String(sent?.headers['user-agent'])).toMatch(/^antigravity\/cli\/\d+\.\d+\.\d+ \(aidev_client; os_type=[a-z]+; arch=[a-z0-9]+; cl=\d+; auth_method=consumer\)$/);
    expect(sent?.headers['x-client-name']).toBeUndefined();
    expect(String(sent?.headers['x-machine-session-id'])).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent?.headers['x-metro-key']).toBeUndefined();
    expect(sent?.body).toMatchObject({ model: 'gemini-3-pro', project: 'metro-project-1', userAgent: 'antigravity', requestType: 'agent' });
    const request = sent?.body.request as { contents: unknown; systemInstruction: { parts: { text: string }[] }; tools: unknown; generationConfig: unknown; sessionId: string };
    expect(request.contents).toEqual([{ role: 'user', parts: [{ text: 'Hello' }] }]);
    expect(request.systemInstruction.parts.at(-1)).toEqual({ text: 'Be brief.' });
    expect(request.tools).toEqual([{ functionDeclarations: [{ name: 'Read', description: '', parameters: { type: 'object' } }] }]);
    expect(request.generationConfig).toEqual({ maxOutputTokens: 1000, thinkingConfig: { includeThoughts: true, thinkingLevel: 'low' } });
    expect(request.sessionId).toBe('sess-1');
  });

  test('frames that end in CRLF are read too, and a whole answer comes back as one message', async () => {
    answer = () => ok('\r\n\r\n');
    expect((await ask()).text).toContain('"text_delta","text":"lo"');
    answer = () => ({ status: 200, text: JSON.stringify({ response: { candidates: [{ content: { parts: [{ text: 'Whole' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1 } } }) });
    const whole = await ask({ stream: false });
    expect(whole.status).toBe(200);
    expect(JSON.parse(whole.text)).toMatchObject({ type: 'message', content: [{ type: 'text', text: 'Whole' }], stop_reason: 'end_turn' });
    expect(seen.at(-1)?.url).toBe('/v1internal:generateContent');
  });

  test('a refused token is renewed once and the request sent again', async () => {
    answer = (request) => (request.headers.authorization === 'Bearer ya29.at-1' ? refusal(401, { message: 'expired', status: 'UNAUTHENTICATED' }) : ok());
    const { status, text } = await ask();
    expect(status).toBe(200);
    expect(text).toContain('"text_delta"');
    expect(refreshes).toEqual([connectionId('gemini')]);
    expect(seen.map((request) => request.headers.authorization)).toEqual(['Bearer ya29.at-1', 'Bearer ya29.at-2']);
  });

  test('a connection that is not signed in, or cannot be renewed, never answers 401', async () => {
    Object.assign(setup.connections[0] ?? {}, { gemini: null });
    const signedOut = await ask();
    expect(signedOut.status).toBe(400);
    expect(signedOut.text).toContain('Gemini is not signed in');
    Object.assign(setup.connections[0] ?? {}, { gemini: geminiAccess() });
    answer = () => refusal(401, { message: 'revoked', status: 'UNAUTHENTICATED' });
    const refused = await ask();
    expect(refused.status).toBe(403);
    expect(refused.text).toContain('permission_error');
  });

  test('a 5xx or a 429 tries the other host, and a quota wall names what Google said', async () => {
    answer = (request) => (request.host === 'daily' ? refusal(503, { message: 'down' }) : ok());
    expect((await ask()).status).toBe(200);
    expect(seen.map((request) => request.host)).toEqual(['daily', 'prod']);
    seen.length = 0;
    answer = () => refusal(429, { message: 'Resource has been exhausted', status: 'RESOURCE_EXHAUSTED', details: [{ reason: 'QUOTA_EXHAUSTED', metadata: { model: 'gemini-3-pro' } }, { retryDelay: '3600s' }] });
    const walled = await ask();
    expect(walled.status).toBe(429);
    expect(JSON.parse(walled.text)).toEqual({ type: 'error', error: { type: 'rate_limit_error', message: 'Resource has been exhausted (QUOTA_EXHAUSTED; model=gemini-3-pro; retry after 3600s)' } });
    expect(seen.map((request) => request.host)).toEqual(['daily', 'prod']);
  });

  test("a refusal logs Google's reason codes apart from its words, which gateway.metro.box keeps out of the logs", async () => {
    const warn = spyOn(log, 'warn');
    try {
      const words = 'a sentence that could echo the prompt';
      answer = () => refusal(429, { message: words, status: 'RESOURCE_EXHAUSTED', details: [{ reason: 'MODEL_CAPACITY_EXHAUSTED', metadata: { model: 'gemini-4-neon-low', note: words, quota_metric: 'has spaces in it' } }, { retryDelay: '42s' }, { reason: 'not a code' }] });
      expect((await ask()).status).toBe(429);
      const logged = warn.mock.calls.map(([fields]) => fields).filter((fields): fields is Record<string, unknown> => typeof fields === 'object' && fields !== null && 'reason' in fields);
      expect(logged.map((fields) => fields.reason)).toEqual(['MODEL_CAPACITY_EXHAUSTED; model=gemini-4-neon-low; retry after 42s']);
    } finally {
      warn.mockRestore();
    }
  });

  test('a 429 hands the request to the next model of the route', async () => {
    const openrouter = await listen(createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'message', content: [{ type: 'text', text: 'from the backup' }] }));
    }));
    setup.fallbacks = [{ connection: connectionId('openrouter'), model: 'google/gemini-3-pro' }];
    answer = () => refusal(429, { message: 'Resource has been exhausted' });
    const deps: GatewayDeps = { setup: () => setup, identify: () => true, gemini: { base: bases, refresh: renew }, openrouterBase: openrouter };
    const res = await askGateway(await startGateway(deps), { model: 'gemini:gemini-3-pro', max_tokens: 10, messages: [{ role: 'user', content: 'Hi' }] }, { 'x-metro-key': 'k' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('from the backup');
  });

  test('a refused thinking level is sent again without it, and any other 400 is relayed', async () => {
    answer = (request) => {
      const config = (request.body.request as { generationConfig: { thinkingConfig?: unknown } }).generationConfig;
      return config.thinkingConfig === undefined ? ok() : refusal(400, { message: 'Invalid value at thinking_level' });
    };
    expect((await ask({ output_config: { effort: 'medium' } })).status).toBe(200);
    expect(seen).toHaveLength(2);
    answer = () => refusal(400, { message: 'Unknown name "propertyNames"' });
    const relayed = await ask({ output_config: { effort: 'medium' } });
    expect(relayed.status).toBe(400);
    expect(relayed.text).toContain('propertyNames');
    expect(seen).toHaveLength(3);
  });

  test('token counting is an estimate, and the model list names the Gemini step', async () => {
    const counted = await fetch(`${base}/gateway/v1/messages/count_tokens`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-metro-key': 'mk_ok' }, body: JSON.stringify({ model: 'gemini:gemini-3-pro', messages: [{ role: 'user', content: 'Hello' }] }) });
    expect(await counted.json()).toEqual({ input_tokens: expect.any(Number) });
    expect(seen).toHaveLength(0);
    const listed = (await (await fetch(`${base}/gateway/v1/models`, { headers: { 'x-metro-key': 'mk_ok' } })).json()) as { data: { id: string }[] };
    expect(listed.data.map((model) => model.id)).toEqual(['gemini:gemini-3-pro']);
  });
});
