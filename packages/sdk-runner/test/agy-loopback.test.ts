import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { request } from 'node:http';
import { openLoopback, type Loopback } from '../src/agy-loopback.ts';

const PORT = 10000 + Math.floor(Math.random() * 19000);
const PREFIX = '/gateway/gemini/chat0000001/conn0000001/gemini-4-neon-low';
const KEY = `mrk_${'K'.repeat(43)}`;

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

let seen: Seen[] = [];
let daemon: ReturnType<typeof Bun.serve>;
let loop: Loopback;

function rawStatus(path: string): Promise<number> {
  const at = new URL(loop.url);
  return new Promise((resolve, reject) => {
    const req = request({ host: at.hostname, port: at.port, path, headers: { authorization: `Bearer ${KEY}` } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll(() => {
  daemon = Bun.serve({
    port: PORT,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      seen.push({ method: req.method, url: `${url.pathname}${url.search}`, headers: Object.fromEntries(req.headers), body: await req.text() });
      if (url.pathname.endsWith(':streamGenerateContent')) return new Response('data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n', { headers: { 'content-type': 'text/event-stream' } });
      return Response.json({ models: [] }, { status: 200 });
    },
  });
  loop = openLoopback(`http://127.0.0.1:${String(PORT)}${PREFIX}`);
});

afterAll(async () => {
  loop.close();
  await daemon.stop(true);
});

beforeEach(() => {
  seen = [];
});

describe('the loopback relay agy calls for its model', () => {
  test('sits on 127.0.0.1 with the same path, since agy calls a plain http gateway only on loopback', () => {
    expect(loop.url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+${PREFIX}$`));
    expect(loop.url).not.toContain(`:${String(PORT)}/`);
  });

  test('passes a list call on with only the key, the type and accept, and answers what the daemon answered', async () => {
    const res = await fetch(`${loop.url}/v1beta/models?pageSize=1000`, { headers: { authorization: `Bearer ${KEY}`, accept: 'application/json', 'x-goog-api-key': 'other', cookie: 'c=1' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ models: [] });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(`${PREFIX}/v1beta/models?pageSize=1000`);
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(seen[0]?.headers['x-goog-api-key']).toBeUndefined();
    expect(seen[0]?.headers.cookie).toBeUndefined();
  });

  test('passes a model call body on and streams the answer back as it came', async () => {
    const res = await fetch(`${loop.url}/v1beta/models/gemini-4-neon-low:streamGenerateContent?alt=sse`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: '{"contents":[]}' });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(await res.text()).toBe('data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n');
    expect(seen[0]).toMatchObject({ method: 'POST', body: '{"contents":[]}' });
  });

  test('refuses any other address of the daemon, even one written with dot segments', async () => {
    expect((await fetch(`${loop.url.replace(PREFIX, '')}/mcp`, { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(404);
    expect(await rawStatus(`${PREFIX}/../../../../../mcp`)).toBe(404);
    expect(await rawStatus('/gateway/gemini/chat0000002/conn0000001/gemini-4-neon-low/v1beta/models')).toBe(404);
    expect(seen).toHaveLength(0);
  });

  test('answers a Google-shaped 502 when the daemon cannot be reached', async () => {
    const gone = openLoopback(`http://127.0.0.1:${String(PORT === 29999 ? 29998 : PORT + 1)}${PREFIX}`);
    try {
      const res = await fetch(`${gone.url}/v1beta/models`, { headers: { authorization: `Bearer ${KEY}` } });
      expect(res.status).toBe(502);
      expect(((await res.json()) as { error: { status: string } }).error.status).toBe('UNAVAILABLE');
    } finally {
      gone.close();
    }
  });
});
