import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { runnerModel, type ModelSetup } from '@metro-labs/inference/model-config';
import { askGateway, closeServers, listen, readingServer, startGateway } from './gateway-fixture.ts';
import { connectionId, makeConnection, setupOf } from './model-fixture.ts';
import { COMPACTION_HINTS, HELPER_HEADERS } from './compaction-fixture.ts';

const HOUR = { type: 'ephemeral', ttl: '1h' };
const BETAS = { 'anthropic-beta': 'extended-cache-ttl-2025-04-11' };

const seen: string[] = [];
let cfg: ModelSetup;
let base = '';

beforeAll(async () => {
  const upstream = readingServer((_req, body, res) => {
    seen.push(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"msg_1","type":"message"}');
  });
  const upstreamBase = await listen(upstream);
  base = await startGateway({ setup: () => cfg, identify: (key: string) => key === 'mk_ok', anthropicBase: upstreamBase, openrouterBase: upstreamBase });
});

afterAll(closeServers);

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
  model: runnerModel(cfg) ?? '',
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
  const res = await askGateway(base, turn(), { ...BETAS, ...headers });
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
