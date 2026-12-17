import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { handleGatewayRequest, resetGatewayState } from '@metro-labs/inference/gateway';
import type { ModelSetup } from '@metro-labs/inference/model-config';
import { connectionId, makeConnection, setupOf } from './model-fixture.ts';
import { COMPACTION_HINTS, HELPER_HEADERS } from './compaction-fixture.ts';

const HOUR = { type: 'ephemeral', ttl: '1h' };
const BETAS = { 'anthropic-beta': 'extended-cache-ttl-2025-04-11' };

const seen: string[] = [];
let upstream: Server;
let gateway: Server;
let cfg: ModelSetup;
let base = '';
let upstreamBase = '';

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((r) => {
    server.listen(0, '127.0.0.1', r);
  });
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
};

beforeAll(async () => {
  upstream = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"id":"msg_1","type":"message"}');
    });
  });
  upstreamBase = await listen(upstream);
  gateway = createServer((req, res) => {
    const deps = { setup: () => cfg, identify: (key: string) => key === 'mk_ok', anthropicBase: upstreamBase, openrouterBase: upstreamBase };
    if (handleGatewayRequest(req, res, deps)) return;
    res.writeHead(404).end();
  });
  base = await listen(gateway);
});

afterAll(() => {
  upstream.close();
  gateway.close();
});

const routeOf = (provider: 'anthropic' | 'openrouter', model: string): ModelSetup => ({
  ...setupOf(provider, [makeConnection(provider, { apiKey: 'sk-test' })]),
  primary: { connection: connectionId(provider), model },
  effort: { main: 'asked', helpers: 'asked' },
});

beforeEach(() => {
  resetGatewayState();
  seen.length = 0;
  cfg = routeOf('anthropic', 'claude-sonnet-5-5');
});

const turn = (): Record<string, unknown> => ({
  model: 'claude-sonnet-5-5',
  max_tokens: 8,
  tools: [{ name: 'Bash', description: 'Runs a command.', input_schema: { type: 'object' }, cache_control: HOUR }],
  system: [{ type: 'text', text: 'rules', cache_control: HOUR }],
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'first', cache_control: HOUR }] },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: [{ type: 'text', text: 'second', cache_control: HOUR }] },
  ],
});

const post = async (headers: Record<string, string>): Promise<Record<string, unknown>> => {
  const res = await fetch(`${base}/gateway/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-metro-key': 'mk_ok', ...BETAS, ...headers },
    body: JSON.stringify(turn()),
  });
  expect(res.status).toBe(200);
  return JSON.parse(seen.at(-1) ?? '{}') as Record<string, unknown>;
};

const controls = (blocks: unknown): unknown[] => (blocks as { cache_control?: unknown }[]).map((block) => block.cache_control);
const messageControls = (sent: Record<string, unknown>): unknown[] =>
  (sent.messages as { content: unknown }[]).flatMap((message) => (Array.isArray(message.content) ? controls(message.content) : []));

describe('the prompt cache a request writes', () => {
  test("a main thread's request keeps its one-hour cache everywhere, so a chat answered after five quiet minutes still reads it", async () => {
    const sent = await post({});
    expect(controls(sent.tools)).toEqual([HOUR]);
    expect(controls(sent.system)).toEqual([HOUR]);
    expect(messageControls(sent)).toEqual([HOUR, HOUR]);
  });

  test("a worker's messages are cached for five minutes, since its next call comes seconds later, while tools and system keep the hour they share", async () => {
    const sent = await post(HELPER_HEADERS);
    expect(controls(sent.tools)).toEqual([HOUR]);
    expect(controls(sent.system)).toEqual([HOUR]);
    expect(messageControls(sent)).toEqual([{ type: 'ephemeral' }, { type: 'ephemeral' }]);
  });

  test("a compaction's messages are cached for five minutes, since the summary replaces them", async () => {
    const sent = await post(COMPACTION_HINTS);
    expect(controls(sent.system)).toEqual([HOUR]);
    expect(messageControls(sent)).toEqual([{ type: 'ephemeral' }, { type: 'ephemeral' }]);
  });

  test('the OpenRouter route does the same for a worker', async () => {
    cfg = routeOf('openrouter', 'anthropic/claude-sonnet-5.5');
    const sent = await post(HELPER_HEADERS);
    expect(controls(sent.system)).toEqual([HOUR]);
    expect(messageControls(sent)).toEqual([{ type: 'ephemeral' }, { type: 'ephemeral' }]);
    const main = await post({});
    expect(messageControls(main)).toEqual([HOUR, HOUR]);
  });
});
