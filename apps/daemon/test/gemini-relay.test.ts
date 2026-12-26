import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { request, type IncomingMessage, type ServerResponse } from 'node:http';
import { log } from '@metro-labs/core/log';
import { agentIdForKey, setKeyMap, setRunnerKey } from '../src/agents/keys.ts';
import { handleGatewayRelay, type RelayDeps } from '../src/gateway/relay.ts';
import { serve, serveApi, type Served } from './serve.ts';

const TOKEN = `mcp_${'T'.repeat(43)}`;
const RUNNER_KEY = `mrk_${'R'.repeat(43)}`;
const AGENT_KEY = `mk_${'A'.repeat(43)}`;
const CHAT = 'chat0000001';
const SECRET = 'chatPriv001';
const GEMINI = 'connGemini1';
const MODEL = 'gemini-4-neon-low';
const BODY = '{"contents":[{"parts":[{"text":"hi"}]}],"labels":{"a":"b"}}';
const STREAM = 'data: {"candidates":[]}\n\n';

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

const seen: Seen[] = [];
let status = 200;
let upstream: Served;
let box: Served;
let reregistered = 0;

beforeAll(async () => {
  setKeyMap([{ key: AGENT_KEY, agentId: 'agent000001' }]);
  setRunnerKey(RUNNER_KEY);
  upstream = await serve((req, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(status, { 'content-type': 'text/event-stream' }).end(STREAM);
    });
  });
  const deps = (): RelayDeps => ({ url: upstream.base, identify: (key) => agentIdForKey(key) !== undefined, token: () => TOKEN, reregister: () => { reregistered += 1; }, chatAskers: (chat) => (chat === CHAT || chat === SECRET ? ['user_01ALICE'] : []), privateChat: (chat) => chat === SECRET });
  box = await serveApi((req, res) => handleGatewayRelay(req, res, deps()));
});

afterAll(async () => {
  setRunnerKey(null);
  setKeyMap([]);
  await upstream.close();
  await box.close();
});

beforeEach(() => {
  seen.length = 0;
  status = 200;
  reregistered = 0;
});

const address = (rest: string, chat = CHAT): string => `${box.base}/gateway/gemini/${chat}/${GEMINI}/${MODEL}/v1beta/${rest}`;

function rawStatus(path: string): Promise<number> {
  const at = new URL(box.base);
  return new Promise((resolve, reject) => {
    const req = request({ host: at.hostname, port: at.port, path, method: 'POST', headers: { authorization: `Bearer ${RUNNER_KEY}` } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

const ask = (key: string, rest = 'models/gemini-4-neon:streamGenerateContent?alt=sse', headers: Record<string, string> = {}): Promise<Response> =>
  fetch(address(rest), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'user-agent': 'antigravity/1.6.1 linux/amd64', 'x-goog-ext-525006001-bin': 'CgA=', 'x-metro-model': 'connOther01/gemini-x', 'x-metro-chat-users': 'user_01FORGED', ...headers },
    body: BODY,
  });

describe("the daemon relays agy's Gemini API calls from the runner", () => {
  test("a call with the runner key goes to gateway.metro.box with the MCP token, the chat and its askers, nothing of agy's own headers, and streams back as it came", async () => {
    const logged: unknown[] = [];
    const spies = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')].map((spy) => spy.mockImplementation((...args: unknown[]) => { if (args.some((arg) => typeof arg === 'string' && arg.startsWith('gateway'))) logged.push(args); }));
    try {
      const res = await ask(RUNNER_KEY);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(STREAM);
      const [up] = seen;
      expect(up?.url).toBe(`/v1/gemini/${GEMINI}/${MODEL}/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`);
      expect(up?.body).toBe(BODY);
      expect(up?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'x-metro-chat': CHAT, 'x-metro-chat-users': 'user_01ALICE', 'content-type': 'application/json' });
      expect(up?.headers['x-metro-model']).toBeUndefined();
      expect(up?.headers['x-goog-ext-525006001-bin']).toBeUndefined();
      expect(JSON.stringify(up)).not.toContain(RUNNER_KEY);
      expect(JSON.stringify(logged)).not.toContain(RUNNER_KEY);
      expect(JSON.stringify(logged)).not.toContain(CHAT);
      const list = await fetch(address('models?pageSize=1000'), { headers: { authorization: `Bearer ${RUNNER_KEY}` } });
      expect(list.status).toBe(200);
      expect(seen[1]).toMatchObject({ method: 'GET', url: `/v1/gemini/${GEMINI}/${MODEL}/v1beta/models?pageSize=1000`, body: '' });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  test('a private chat never tells the gateway its id', async () => {
    expect((await fetch(address('models', SECRET), { headers: { authorization: `Bearer ${RUNNER_KEY}` } })).status).toBe(200);
    expect(seen[0]?.headers['x-metro-chat-users']).toBe('user_01ALICE');
    expect(JSON.stringify(seen)).not.toContain(SECRET);
  });

  test('the agent or runner key opens it only in Authorization and only on this machine, and a bad address is refused', async () => {
    expect((await ask(AGENT_KEY)).status).toBe(200);
    expect((await ask(`mrk_${'W'.repeat(43)}`)).status).toBe(401);
    expect((await fetch(address('models'), { headers: { 'x-goog-api-key': RUNNER_KEY } })).status).toBe(401);
    expect((await fetch(address('models'), { headers: { authorization: RUNNER_KEY } })).status).toBe(401);
    expect((await ask(RUNNER_KEY, 'models', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'emma.agents.metro.box' })).status).toBe(401);
    expect((await fetch(address('models', 'not-a-chat'), { headers: { authorization: `Bearer ${RUNNER_KEY}` } })).status).toBe(404);
    expect((await fetch(address('tunedModels'), { headers: { authorization: `Bearer ${RUNNER_KEY}` } })).status).toBe(404);
    expect(await rawStatus(`/gateway/gemini/${CHAT}/${GEMINI}/${MODEL}/v1beta/../../../../../v1/messages`)).toBe(404);
    expect(await rawStatus(`/gateway/gemini/${CHAT}/${GEMINI}/../v1beta/models`)).toBe(404);
    expect((await fetch(address('models'), { method: 'DELETE', headers: { authorization: `Bearer ${RUNNER_KEY}` } })).status).toBe(405);
    expect(seen).toHaveLength(1);
  });

  test('a refused MCP token registers again and answers a Google-shaped 503', async () => {
    status = 401;
    const refused = await ask(RUNNER_KEY);
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { error: { status: string } }).error.status).toBe('UNAVAILABLE');
    expect(reregistered).toBe(1);
  });
});
