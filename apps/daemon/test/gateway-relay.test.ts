import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setRunnerKey } from '../src/agents/keys.ts';
import { gatewayUrl, handleGatewayRelay, type RelayDeps } from '../src/gateway/relay.ts';
import { serve, serveApi, type Served } from './serve.ts';

const TOKEN = `mcp_${'T'.repeat(43)}`;
const AGENT_KEY = 'mk_ok';
const CHAT_ASKERS: Record<string, string[]> = { chat0000001: ['user_01ALICE', 'user_01BOB'], chatPriv001: ['user_01ALICE'] };

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

const seen: Seen[] = [];
let answer: (res: ServerResponse) => void = () => undefined;
let upstream: Served;
let upstreamBase = '';
let box: Served;
let boxBase = '';
let token: string | null = TOKEN;
let reregistered = 0;

beforeAll(async () => {
  upstream = await serve((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      answer(res);
    });
  });
  upstreamBase = upstream.base;
  const deps = (): RelayDeps => ({ url: upstreamBase, identify: (key) => key === AGENT_KEY, token: () => token, reregister: () => { reregistered += 1; }, chatAskers: (chat) => CHAT_ASKERS[chat] ?? [], privateChat: (chat) => chat.startsWith('chatPriv') });
  box = await serveApi((req, res) => handleGatewayRelay(req, res, deps()));
  boxBase = box.base;
});

afterAll(async () => {
  await upstream.close();
  await box.close();
});

beforeEach(() => {
  seen.length = 0;
  token = TOKEN;
  reregistered = 0;
  answer = (res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('event: message_start\ndata: {"type":"message_start"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n');
  };
});

const ask = (path: string, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${boxBase}/gateway${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-metro-key': AGENT_KEY, authorization: 'Bearer sk-ant-oat01-own-login', 'x-api-key': AGENT_KEY, 'x-claude-code-agent-id': 'worker-1', 'anthropic-beta': 'oauth-2025-04-20', ...headers },
    body: '{"model":"claude-sonnet-5-5","messages":[]}',
  });

describe('the box relays its model requests to gateway.metro.box', () => {
  test('the request goes up with the box token instead of any login or key, the hints kept, and the stream comes back', async () => {
    const res = await ask('/v1/messages?beta=true');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('message_start');
    expect(seen).toHaveLength(1);
    const [up] = seen;
    expect(up).toMatchObject({ method: 'POST', url: '/v1/messages?beta=true', body: '{"model":"claude-sonnet-5-5","messages":[]}' });
    expect(up?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(up?.headers['x-api-key']).toBeUndefined();
    expect(up?.headers['x-metro-key']).toBeUndefined();
    expect(up?.headers['x-claude-code-agent-id']).toBe('worker-1');
    expect(up?.headers['anthropic-beta']).toBe('oauth-2025-04-20');
  });

  test('a request of a metro.box chat goes up with its chat id and the people its session works for; the agent session and a client never set them', async () => {
    await ask('/v1/messages', { 'x-metro-chat': 'chat0000001', 'x-metro-chat-users': 'user_01FORGED', 'x-metro-model': 'connAAAAAAA/gpt-6.3' });
    await ask('/v1/messages', { 'x-metro-chat-users': 'user_01FORGED' });
    await ask('/v1/messages', { 'x-metro-chat': 'chat0000002' });
    await ask('/v1/messages', { 'x-metro-chat': '../etc' });
    expect(seen.map((up) => up.headers['x-metro-chat-users'] ?? null)).toEqual(['user_01ALICE,user_01BOB', null, null, null]);
    expect(seen.map((up) => up.headers['x-metro-chat'] ?? null)).toEqual(['chat0000001', null, 'chat0000002', null]);
    expect(seen[0]?.headers['x-metro-model']).toBe('connAAAAAAA/gpt-6.3');
  });

  test('a private chat never tells the gateway its id, only the people it works for', async () => {
    await ask('/v1/messages', { 'x-metro-chat': 'chatPriv001' });
    await ask('/v1/messages', { 'x-metro-chat': 'chatPriv002' });
    expect(seen.map((up) => up.headers['x-metro-chat-users'] ?? null)).toEqual(['user_01ALICE', null]);
    expect(seen.map((up) => up.headers['x-metro-worker-scope'] ?? null)).toEqual([null, 'unknown']);
    expect(JSON.stringify(seen)).not.toContain('chatPriv');
  });

  test('worker lookup ignores client scopes, uses the daemon askers, and never treats a runner or malformed chat as the persistent agent', async () => {
    const path = '/v1/worker-models';
    const forged = { 'x-metro-worker-scope': 'agent', 'x-metro-chat-users': 'user_01FORGED' };
    await ask(path, forged);
    await ask(path, { ...forged, 'x-metro-chat': 'chat0000001' });
    await ask(path, { ...forged, 'x-metro-chat': 'bad' });
    setRunnerKey(AGENT_KEY);
    try {
      await ask(path, forged);
    } finally {
      setRunnerKey(null);
    }
    expect(seen.map(({ headers }) => headers['x-metro-worker-scope'])).toEqual(['agent', undefined, 'unknown', 'unknown']);
    expect(seen.map(({ headers }) => headers['x-metro-chat-users'])).toEqual([undefined, 'user_01ALICE,user_01BOB', undefined, undefined]);
  });

  test('a stream cut before its end reaches Claude Code with an error, a complete one as it came', async () => {
    expect(await (await ask('/v1/messages')).text()).not.toContain('api_error');
    answer = (res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('event: message_start\ndata: {"type":"message_start"}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t","name":"mcp__metro__react","input":{}}}\n\n');
    };
    const text = await (await ask('/v1/messages')).text();
    expect(text.slice(text.lastIndexOf('event: '))).toContain('ended its stream before the answer was complete');
  });

  test("Codex's own Responses request goes up like a message, with its chat, and its stream comes back as it came, even cut short", async () => {
    const cut = 'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\nevent: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel';
    answer = (res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(cut);
    };
    const res = await ask('/v1/responses', { 'x-metro-chat': 'chat0000001', 'session-id': 'sess-1', originator: 'codex_app_server' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(cut);
    const [up] = seen;
    expect(up).toMatchObject({ method: 'POST', url: '/v1/responses', body: '{"model":"claude-sonnet-5-5","messages":[]}' });
    expect(up?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'x-metro-chat': 'chat0000001', 'x-metro-chat-users': 'user_01ALICE,user_01BOB', 'session-id': 'sess-1', originator: 'codex_app_server' });
    expect(up?.headers['x-metro-key']).toBeUndefined();
    expect(up?.headers['x-api-key']).toBeUndefined();
  });

  test('without the agent key, or through the public address, nothing goes up', async () => {
    expect((await ask('/v1/messages', { 'x-metro-key': 'wrong' })).status).toBe(401);
    expect((await ask('/v1/messages', { 'x-forwarded-host': 'box.agents.metro.box', 'x-forwarded-for': '1.2.3.4' })).status).toBe(401);
    expect((await ask('/v1/other')).status).toBe(404);
    expect(seen).toEqual([]);
  });

  test('an agent not linked yet gets a 503 that says so, and nothing goes up', async () => {
    token = null;
    const res = await ask('/v1/messages');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('not linked to its organization yet');
    expect(seen).toEqual([]);
  });

  test('a 401 from the gateway is never shown to Claude Code: a 503, and the token is registered again', async () => {
    answer = (res) => {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"authentication_error","message":"no"}}');
    };
    const res = await ask('/v1/messages');
    expect(res.status).toBe(503);
    expect(reregistered).toBe(1);
  });

  test('with no gateway set, every model request is a 503 that says so, and nothing goes up', async () => {
    const off: RelayDeps = { url: null, identify: () => true, token: () => TOKEN, reregister: () => undefined };
    const server = await serveApi((req, res) => handleGatewayRelay(req, res, off));
    const base = server.base;
    try {
      const res = await fetch(`${base}/gateway/v1/messages`, { method: 'POST', headers: { 'x-metro-key': AGENT_KEY }, body: '{}' });
      expect(res.status).toBe(503);
      expect(await res.text()).toContain('no model gateway');
      expect(seen).toEqual([]);
    } finally {
      await server.close();
    }
  });

  test('a gateway that cannot be reached is a 502 Claude Code retries, and HEAD hello stays local', async () => {
    const down: RelayDeps = { url: 'http://127.0.0.1:1', identify: () => true, token: () => TOKEN, reregister: () => undefined };
    const server = await serveApi((req, res) => handleGatewayRelay(req, res, down));
    const base = server.base;
    try {
      expect((await fetch(`${base}/gateway/v1/messages`, { method: 'POST', headers: { 'x-metro-key': 'k' }, body: '{}' })).status).toBe(502);
      expect((await fetch(`${base}/gateway/api/hello`, { method: 'HEAD' })).status).toBe(200);
    } finally {
      await server.close();
    }
  });
});

describe('METRO_GATEWAY_URL', () => {
  test('defaults to gateway.metro.box, empty means no gateway, and a plain http address elsewhere is ignored', () => {
    expect(gatewayUrl({})).toBe('https://gateway.metro.box');
    expect(gatewayUrl({ METRO_GATEWAY_URL: '' })).toBeNull();
    expect(gatewayUrl({ METRO_GATEWAY_URL: 'http://127.0.0.1:8440/' })).toBe('http://127.0.0.1:8440');
    expect(gatewayUrl({ METRO_GATEWAY_URL: 'http://gateway.example.com' })).toBeNull();
  });
});
