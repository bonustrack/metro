import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMetroMcp } from '../src/mcp/index.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { setAgentMap } from '../src/agents/map.ts';
import { publishEvent, type MetroEvent } from '@metro-labs/core/events';
import { msgOn } from './mcp-probe.ts';
import { serve, type Served } from './serve.ts';

const TOKEN = 'mk_test_agent_key';
setKeyMap([{ key: TOKEN, agentId: 'agent000001' }]);
beforeAll(() => setAgentMap({ 'discord-bot/acc': 'agent000001' }, { ['agent000001']: 'Tony' }));
afterAll(() => setAgentMap({}, {}));


const msgEvent = (text: string): MetroEvent => msgOn('metro://discord-bot/acc/chan1', text, 'metro://discord-bot/acc/sender1');

let server: Served | undefined;
afterAll(async () => {
  await server?.close();
});

describe('real SDK client over raw GET SSE', () => {
  test('a burst of N channel notifications all arrive in order; tool call still works', async () => {
    const handler = await createMetroMcp();
    handler.startInbound();
    server = await serve((req, res) => {
      void handler.httpHandler(req, res);
    });
    const url = new URL(`${server.base}/mcp?token=${TOKEN}`);

    const received: string[] = [];
    const client = new Client({ name: 'burst-probe', version: '0.0.0' });
    client.fallbackNotificationHandler = (n: {
      method?: string;
      params?: { content?: string };
    }): Promise<void> => {
      if (n.method === 'notifications/claude/channel') {
        const content = n.params?.content;
        if (typeof content === 'string') received.push(content);
      }
      return Promise.resolve();
    };

    const transport = new StreamableHTTPClientTransport(url);
    await client.connect(transport);

    const tools = await client.listTools();
    expect(tools.tools.length).toBeGreaterThan(0);

    await new Promise((r) => setTimeout(r, 250));

    const N = 25;
    const expected: string[] = [];
    for (let i = 0; i < N; i += 1) {
      const text = `burst-${i}`;
      expected.push(text);
      publishEvent(msgEvent(text));
    }

    const start = Date.now();
    while (Date.now() - start < 8000) {
      if (expected.every((e) => received.includes(e))) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const got = received.filter((c) => c.startsWith('burst-'));
    expect(got).toEqual(expected);

    await client.close();
  }, 20000);
});
