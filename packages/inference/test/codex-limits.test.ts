import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { randomInt } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { handleGatewayRequest, resetGatewayState, type GatewayDeps } from '@metro-labs/inference/gateway';
import { holdOf } from '@metro-labs/inference/fallback';
import { noteUsage } from '@metro-labs/inference/usage';
import type { Connection, ModelSetup, Route } from '@metro-labs/inference/model-config';
import { codexAccess, makeConnection } from './model-fixture.ts';

const MODEL = 'gpt-6.2-astra';
const NOW = Date.parse('2026-12-09T10:00:00.000Z');
const MINUTE = 60_000;
const RESET = NOW + 2 * 60 * MINUTE;

type Answer = (res: ServerResponse) => void;

const account = (n: number): Connection =>
  makeConnection('codex', {
    id: `cn-codex-${String(n)}`,
    label: `Codex (ChatGPT) ${String(n)}`,
    codex: codexAccess({ accessToken: `at-${String(n)}`, expiresAt: NOW + 24 * 60 * MINUTE }),
  });

const servers: Server[] = [];
const answers = new Map<string, Answer>();
const seen: string[] = [];
let base = '';
let cfg: ModelSetup;

async function listen(server: Server): Promise<string> {
  const port = randomInt(10_000, 30_000);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  servers.push(server);
  return `http://127.0.0.1:${String(port)}`;
}

const answered = (n: string): Answer => (res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const events = [
    { type: 'response.created', response: { id: 'r1' } },
    { type: 'response.output_item.done', item: { id: 'm', type: 'message', content: [{ type: 'output_text', text: `from codex ${n}` }] } },
    { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 3, output_tokens: 1 } } },
  ];
  for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
};

const refused =
  (status: number, error: Record<string, unknown>, headers: Record<string, string> = {}): Answer =>
  (res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify({ error }));
  };

const usedUp = (fields: Record<string, unknown> = { resets_at: RESET / 1000, resets_in_seconds: (RESET - NOW) / 1000 }): Answer =>
  refused(429, { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'plus', ...fields });

const planWall = (headers: Record<string, string> = {}): Answer =>
  refused(429, { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached.' }, headers);

const failedInStream: Answer = (res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'r9' } })}\n\n`);
  const failure = { type: 'response.failed', response: { id: 'r9', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached.' } } };
  res.end(`event: response.failed\ndata: ${JSON.stringify(failure)}\n\n`);
};

beforeAll(async () => {
  const upstream = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const n = String(req.headers.authorization ?? '').replace('Bearer at-', '');
      seen.push(`codex ${n}`);
      (answers.get(n) ?? answered(n))(res);
    });
  });
  const at = await listen(upstream);
  const deps: GatewayDeps = { setup: () => cfg, identify: (key) => key === 'mk_ok', codex: { base: at, refresh: () => Promise.resolve(null) } };
  base = await listen(
    createServer((req, res) => {
      if (!handleGatewayRequest(req, res, deps)) res.writeHead(404).end();
    }),
  );
});

afterAll(() => {
  for (const server of servers) server.close();
});

const three = account(3);
const four = account(4);
const two = account(2);

const setupWith = (first: Connection, backups: Connection[]): ModelSetup => ({
  primary: { connection: first.id, model: MODEL },
  fallbacks: backups.map((c) => ({ connection: c.id, model: MODEL })),
  connections: [first, ...backups],
  source: 'organization',
});

const astra = (connection: Connection): Route => ({ connection, model: MODEL });

beforeEach(() => {
  setSystemTime(new Date(NOW));
  resetGatewayState();
  answers.clear();
  seen.length = 0;
  cfg = setupWith(three, [four, two]);
  noteUsage(four.id, { windows: [{ label: 'Weekly', used: 1, resetAt: new Date(NOW + 3 * 24 * 60 * MINUTE).toISOString(), detail: null }], note: null, at: new Date(NOW).toISOString() });
});

afterEach(() => {
  setSystemTime();
});

async function ask(): Promise<{ status: number; text: string }> {
  const res = await fetch(`${base}/gateway/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-metro-key': 'mk_ok', 'x-claude-code-session-id': 'sess-mci' },
    body: JSON.stringify({ model: MODEL, max_tokens: 8, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  return { status: res.status, text: await res.text() };
}

const at = (ms: number): void => {
  setSystemTime(new Date(ms));
};

describe('a Codex plan that is used up rests until its reset (MCI, 2026-12-09)', () => {
  test('the first model answers usage_limit_reached: the backup answers, and minutes later the used-up model is still not asked', async () => {
    answers.set('3', usedUp());
    const first = await ask();
    expect(first.status).toBe(200);
    expect(first.text).toContain('from codex 2');
    expect(seen).toEqual(['codex 3', 'codex 2']);
    at(NOW + 5 * MINUTE);
    expect((await ask()).text).toContain('from codex 2');
    at(NOW + 90 * MINUTE);
    expect((await ask()).text).toContain('from codex 2');
    expect(seen).toEqual(['codex 3', 'codex 2', 'codex 2', 'codex 2']);
    expect(holdOf(astra(three))).toEqual({ reason: 'over its limit', until: new Date(RESET).toISOString() });
  });

  test('once the reset time passes, the first model is asked again', async () => {
    answers.set('3', usedUp());
    await ask();
    answers.delete('3');
    at(RESET + 1000);
    expect((await ask()).text).toContain('from codex 3');
    expect(seen).toEqual(['codex 3', 'codex 2', 'codex 3']);
  });

  test('a backup held by a full window with no reset time is asked again once that reading is an hour old', async () => {
    noteUsage(four.id, { windows: [{ label: '5-hour window', used: 1, resetAt: null, detail: null }], note: null, at: new Date(NOW).toISOString() });
    answers.set('3', usedUp());
    await ask();
    at(NOW + 59 * MINUTE);
    expect((await ask()).text).toContain('from codex 2');
    at(NOW + 61 * MINUTE);
    expect((await ask()).text).toContain('from codex 4');
    expect(seen).toEqual(['codex 3', 'codex 2', 'codex 2', 'codex 4']);
  });

  test('a plan limit inside the stream (response.failed) reaches the client as it did, and the next request goes to the backup', async () => {
    answers.set('3', failedInStream);
    const first = await ask();
    expect(first.status).toBe(200);
    expect(first.text).toContain('"type":"rate_limit_error","message":"Usage limit reached. Manage usage: https://chatgpt.com/settings/usage"');
    expect(seen).toEqual(['codex 3']);
    at(NOW + 5 * MINUTE);
    expect((await ask()).text).toContain('from codex 2');
    expect(seen).toEqual(['codex 3', 'codex 2']);
  });
});

describe('how long a used-up model rests', () => {
  const restsUntil = async (answer: Answer, until: number): Promise<void> => {
    answers.set('3', answer);
    expect((await ask()).text).toContain('from codex 2');
    expect(holdOf(astra(three), until - 1000)).not.toBeNull();
    expect(holdOf(astra(three), until + 1000)).toBeNull();
  };

  test('resets_in_seconds when the answer gives no resets_at', async () => {
    await restsUntil(usedUp({ resets_in_seconds: 1800 }), NOW + 30 * MINUTE);
  });

  test('the retry-after of the refusal when its body names no reset', async () => {
    await restsUntil(planWall({ 'retry-after': '600' }), NOW + 10 * MINUTE);
  });

  test('15 minutes when nothing names a reset, never for good', async () => {
    await restsUntil(planWall(), NOW + 15 * MINUTE);
  });

  test('a reset further than a week away rests the model a week at most', async () => {
    await restsUntil(usedUp({ resets_at: (NOW + 30 * 24 * 60 * MINUTE) / 1000 }), NOW + 7 * 24 * 60 * MINUTE);
  });

  test('a 429 that only carries the reached-limit header counts as a used-up plan', async () => {
    await restsUntil(refused(429, { message: 'Too many requests' }, { 'x-codex-rate-limit-reached-type': 'usage_limit_reached' }), NOW + 15 * MINUTE);
  });

  test('a used-up plan refused with another status is still a 429 that hands over', async () => {
    await restsUntil(refused(403, { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached.' }), NOW + 15 * MINUTE);
  });

  test('a passing rate limit (rate_limit_exceeded) still rests the model one minute only', async () => {
    await restsUntil(refused(429, { code: 'rate_limit_exceeded', message: 'Please try again in 2s.' }), NOW + MINUTE);
  });
});

describe('what ends a rest, and what a route with no backup still does', () => {
  test('with no backup, the used-up model is still asked and its refusal reaches the client as a 429', async () => {
    cfg = setupWith(three, []);
    answers.set('3', usedUp());
    for (let i = 0; i < 2; i++) {
      const res = await ask();
      expect(res.status).toBe(429);
      expect(JSON.parse(res.text)).toEqual({ type: 'error', error: { type: 'rate_limit_error', message: 'The usage limit has been reached' } });
    }
    expect(seen).toEqual(['codex 3', 'codex 3']);
  });

  test('an answer from the resting model ends its rest, so the next request starts with it again', async () => {
    answers.set('3', usedUp());
    await ask();
    expect(holdOf(astra(three))).not.toBeNull();
    answers.delete('3');
    cfg = setupWith(three, []);
    expect((await ask()).text).toContain('from codex 3');
    expect(holdOf(astra(three))).toBeNull();
    cfg = setupWith(three, [four, two]);
    expect((await ask()).text).toContain('from codex 3');
    expect(seen).toEqual(['codex 3', 'codex 2', 'codex 3', 'codex 3']);
  });
});
