import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { createMetroMcp } from '../src/mcp/index.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { setAgentMap } from '../src/agents/map.ts';
import { publishEvent, type MetroEvent } from '@metro-labs/core/events';
import { initSession, msgOn, postInitialize } from './mcp-probe.ts';
import { serve, type Served } from './serve.ts';

const TOKEN = 'mk_test_agent_key';
setKeyMap([{ key: TOKEN, agentId: 'agent000001' }]);
beforeAll(() => setAgentMap({ 'discord-bot/acc': 'agent000001' }, { ['agent000001']: 'Tony' }));
afterAll(() => setAgentMap({}, {}));


const msgEvent = (text: string): MetroEvent => msgOn('metro://discord-bot/acc/chan1', text, 'metro://discord-bot/acc/sender1');

const sseFrames = (chunk: string): Record<string, unknown>[] => {
  const out: Record<string, unknown>[] = [];
  for (const block of chunk.split('\n\n')) {
    const line = block.split('\n').find((l) => l.startsWith('data:'));
    if (!line) continue;
    const json = line.slice(5).trim();
    if (!json) continue;
    try {
      out.push(JSON.parse(json) as Record<string, unknown>);
    } catch {
      // priming / non-JSON frames
    }
  }
  return out;
};

let server: Served | undefined;
let second: Served | undefined;
afterAll(async () => {
  await server?.close();
  await second?.close();
});

describe('MCP session survives daemon restart', () => {
  test('a request with an unknown/stale session id is adopted (not 404) and notifications then flow', async () => {
    const handler = await createMetroMcp();
    handler.startInbound();
    server = await serve((req, res) => {
      void handler.httpHandler(req, res);
    });
    const url = `${server.base}/mcp?token=${TOKEN}`;

    const init = await postInitialize(url);
    expect(init.status).toBe(200);
    const liveSessionId = init.headers.get('mcp-session-id');
    expect(typeof liveSessionId).toBe('string');
    const initFrames = sseFrames(await init.text());
    expect(
      (
        initFrames[0]?.result as
          | { capabilities?: { tools?: { listChanged?: boolean } } }
          | undefined
      )?.capabilities?.tools?.listChanged,
    ).toBe(true);

    const staleSessionId = randomUUID();
    expect(staleSessionId).not.toBe(liveSessionId);

    const ac = new AbortController();
    const sseRes = await fetch(url, {
      method: 'GET',
      signal: ac.signal,
      headers: {
        accept: 'text/event-stream',
        'mcp-session-id': staleSessionId,
        'mcp-protocol-version': '2025-06-18',
      },
    });
    expect(sseRes.status).not.toBe(404);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');

    const received: Record<string, unknown>[] = [];
    let raw = '';
    const reader = sseRes.body?.getReader();
    const decoder = new TextDecoder();
    const pump = (async () => {
      if (!reader) return;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          raw += text;
          for (const f of sseFrames(text)) received.push(f);
        }
      } catch {
        // aborted on teardown
      }
    })();

    await new Promise((r) => setTimeout(r, 200));
    publishEvent(msgEvent('after restart'));

    const start = Date.now();
    while (Date.now() - start < 5000) {
      if (
        received.some(
          (f) =>
            f.method === 'notifications/claude/channel' &&
            (f.params as { content?: string } | undefined)?.content ===
              'after restart',
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 25));
    }
    ac.abort();
    await pump;

    expect(raw.includes(':\n\n')).toBe(true);
    expect(
      received.some(
        (f) =>
          f.method === 'notifications/claude/channel' &&
          (f.params as { content?: string } | undefined)?.content ===
            'after restart',
      ),
    ).toBe(true);
    expect(
      received.some((f) => f.method === 'notifications/tools/list_changed'),
    ).toBe(true);
  }, 15000);
});

describe('the tool list_changed notice', () => {
  test('is not sent to a client that just listed the tools itself', async () => {
    const handler = await createMetroMcp();
    handler.startInbound();
    second = await serve((req, res) => {
      void handler.httpHandler(req, res);
    });
    const url = `${second.base}/mcp?token=${TOKEN}`;

    const sessionId = await initSession(url);

    const ac = new AbortController();
    const sseRes = await fetch(url, {
      method: 'GET',
      signal: ac.signal,
      headers: {
        accept: 'text/event-stream',
        'mcp-session-id': sessionId,
        'mcp-protocol-version': '2025-06-18',
      },
    });
    expect(sseRes.status).toBe(200);

    const received: Record<string, unknown>[] = [];
    const reader = sseRes.body?.getReader();
    const decoder = new TextDecoder();
    const pump = (async () => {
      if (!reader) return;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const f of sseFrames(decoder.decode(value, { stream: true })))
            received.push(f);
        }
      } catch {
        // aborted on teardown
      }
    })();

    await new Promise((r) => setTimeout(r, 500));
    ac.abort();
    await pump;

    expect(
      received.some((f) => f.method === 'notifications/tools/list_changed'),
    ).toBe(false);
  }, 15000);
});
