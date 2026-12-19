import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { ServerResponse } from 'node:http';
import { resetGatewayState, type GatewayDeps } from '@metro-labs/inference/gateway';
import { chainOf, chainStatus, holdOf, noteOverLimit, noteRefused, walkOf } from '@metro-labs/inference/fallback';
import { mergeUsage, noteUsage } from '@metro-labs/inference/usage';
import type { ModelSetup, Route } from '@metro-labs/inference/model-config';
import { deliveredOf } from '@metro-labs/inference/delivered';
import { askGateway, closeServers, listen, readingServer, startGateway } from './gateway-fixture.ts';
import { conn, connectionId, makeConnection, setupOf } from './model-fixture.ts';

const NOW = Date.parse('2026-10-03T23:00:00.000Z');
const LATER = '2026-10-08T07:00:00.000Z';
const EARLIER = '2026-10-03T22:00:00.000Z';

const LOGIN = connectionId('anthropic');
const CLAUDE_TOKEN = `sk-ant-oat01-${'a'.repeat(80)}`;

const setup = (): ModelSetup =>
  setupOf(
    LOGIN,
    [makeConnection('anthropic', { claudeToken: CLAUDE_TOKEN }), makeConnection('openrouter', { apiKey: 'or-key', model: 'openai/gpt-6' }), makeConnection('codex', { model: 'gpt-6-luna' })],
    [
      { connection: LOGIN, model: 'claude-fable-5-1' },
      { connection: connectionId('openrouter'), model: 'anthropic/claude-opus-5-5' },
    ],
  );

const opus = (cfg: ModelSetup): Route => ({ connection: conn(cfg, 'anthropic'), model: 'claude-opus-5-5' });

const window = (label: string, used: number, resetAt: string | null = LATER): { label: string; used: number; resetAt: string | null; detail: null } => ({ label, used, resetAt, detail: null });

const login = (...windows: ReturnType<typeof window>[]): void => {
  noteUsage(LOGIN, { windows, note: null, at: new Date(NOW).toISOString() });
};

const models = (routes: Route[]): string[] => routes.map((r) => `${r.connection.provider}:${r.model}`);

beforeEach(() => {
  resetGatewayState();
});

describe('the order of the models', () => {
  test('the first model comes first, then each fallback in the order the owner set', () => {
    const cfg = setup();
    expect(models(chainOf(opus(cfg), cfg, 'claude-opus-5-5'))).toEqual(['anthropic:claude-opus-5-5', 'anthropic:claude-fable-5-1', 'openrouter:anthropic/claude-opus-5-5']);
    cfg.fallbacks = [...cfg.fallbacks].reverse();
    expect(models(chainOf(opus(cfg), cfg, 'claude-opus-5-5'))).toEqual(['anthropic:claude-opus-5-5', 'openrouter:anthropic/claude-opus-5-5', 'anthropic:claude-fable-5-1']);
  });

  test('a fallback that is not set up, or the same as the first model, is left out; a haiku chore stays haiku on a Claude fallback', () => {
    const cfg = setup();
    cfg.fallbacks = [
      { connection: connectionId('codex'), model: 'gpt-6-luna' },
      { connection: LOGIN, model: 'claude-opus-5-5' },
      { connection: LOGIN, model: 'claude-fable-5-1' },
    ];
    expect(models(chainOf(opus(cfg), cfg, 'claude-opus-5-5'))).toEqual(['anthropic:claude-opus-5-5', 'anthropic:claude-fable-5-1']);
    const haiku: Route = { connection: conn(cfg, 'anthropic'), model: 'claude-haiku-4-5' };
    expect(models(chainOf(haiku, cfg, 'claude-haiku-4-5'))).toEqual(['anthropic:claude-haiku-4-5']);
  });

  test('the list comes as the organization delivered it: an unknown connection is left out, and a fallback with no model is dropped on arrival', () => {
    const cfg = setup();
    cfg.fallbacks = [...cfg.fallbacks, { connection: 'gone', model: 'x' }];
    expect(models(chainOf(opus(cfg), cfg, 'claude-opus-5-5'))).toEqual(['anthropic:claude-opus-5-5', 'anthropic:claude-fable-5-1', 'openrouter:anthropic/claude-opus-5-5']);
    const fallbacks = [{ connection: 'b', model: '' }, { connection: 'c', model: 'n' }, 7, { connection: LOGIN, model: '' }, { connection: 'local:Login123456', model: ' ' }];
    const delivered = deliveredOf({ route: { primary: { connection: 'a', model: 'm' }, fallbacks }, source: 'organization', connections: [] });
    expect(delivered?.route?.fallbacks).toEqual([{ connection: 'c', model: 'n' }]);
  });
});

describe('a model over 95% of its usage is skipped', () => {
  test('a window above 95% skips the model, 95% itself does not', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    login(window('5-hour window', 0.95), window('Weekly', 0.4));
    expect(models(walkOf(chain, NOW).routes)[0]).toBe('anthropic:claude-opus-5-5');
    login(window('5-hour window', 0.96), window('Weekly', 0.4));
    expect(models(walkOf(chain, NOW).routes)).toEqual(['openrouter:anthropic/claude-opus-5-5']);
    expect(holdOf(opus(cfg), NOW)).toEqual({ reason: '5-hour window 96%', until: LATER });
  });

  test('a weekly window of one model skips only that model on the same login', () => {
    const cfg = setup();
    login(window('5-hour window', 0.38), window('Weekly', 0.64), window('Weekly, Fable', 1));
    expect(models(walkOf(chainOf(opus(cfg), cfg, 'claude-opus-5-5'), NOW).routes)).toEqual(['anthropic:claude-opus-5-5', 'openrouter:anthropic/claude-opus-5-5']);
    login(window('Weekly, Opus', 0.99));
    expect(models(walkOf(chainOf(opus(cfg), cfg, 'claude-opus-5-5'), NOW).routes)).toEqual(['anthropic:claude-fable-5-1', 'openrouter:anthropic/claude-opus-5-5']);
  });

  test('a window of one exact model skips only that model of the account', () => {
    const gemini = makeConnection('gemini', { gemini: { accessToken: 'at', expiresAt: NOW + 3_600_000, project: 'p' } });
    noteUsage(gemini.id, { windows: [window('Model, gemini-3-pro', 0.97), window('Model, gemini-3-pro-preview', 0.1)], note: null, at: new Date(NOW).toISOString() });
    expect(holdOf({ connection: gemini, model: 'gemini-3-pro' }, NOW)).toEqual({ reason: 'Model, gemini-3-pro 97%', until: LATER });
    expect(holdOf({ connection: gemini, model: 'gemini-3-pro-preview' }, NOW)).toBeNull();
    expect(holdOf({ connection: gemini, model: 'gemini-3-flash' }, NOW)).toBeNull();
  });

  test('the explicitly shared weekly limit blocks Fable despite its low model bucket', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    login(window('Weekly, all models', 1), window('Weekly, Fable', 0.08));
    expect(models(walkOf(chain, NOW).routes)).toEqual(['openrouter:anthropic/claude-opus-5-5']);
    expect(holdOf({ connection: conn(cfg, 'anthropic'), model: 'claude-fable-5-1' }, NOW)).toEqual({ reason: 'Weekly, all models 100%', until: LATER });
  });

  test('a per-minute token window never skips a model, and when every model is over, the first one is tried', () => {
    const cfg = setup();
    const keyed: Route = { connection: conn(cfg, 'openrouter'), model: 'openai/gpt-6' };
    noteUsage(connectionId('openrouter'), { windows: [window('Tokens per minute', 1)], note: null, at: new Date(NOW).toISOString() });
    expect(holdOf(keyed, NOW)).toBeNull();
    noteUsage(connectionId('openrouter'), { windows: [window('Credits', 0.99, null)], note: null, at: new Date(NOW).toISOString() });
    login(window('Weekly', 1));
    expect(models(walkOf(chainOf(opus(cfg), cfg, 'claude-opus-5-5'), NOW).routes)).toEqual(['anthropic:claude-opus-5-5']);
  });

  test('the page sees each model of the list with its usage, what holds it, and which one is active', () => {
    const cfg = setup();
    cfg.primary = { connection: LOGIN, model: 'claude-opus-5-5' };
    login(window('Weekly', 0.97), window('Weekly, Fable', 0.2));
    const rows = chainStatus(cfg, NOW);
    expect(rows.map((r) => [r.model, r.used, r.hold?.reason ?? null, r.active])).toEqual([
      ['claude-opus-5-5', 0.97, 'Weekly 97%', false],
      ['claude-fable-5-1', 0.97, 'Weekly 97%', false],
      ['anthropic/claude-opus-5-5', null, null, true],
    ]);
  });
});

describe('back to the first model once its window resets', () => {
  test('a window whose reset time has passed no longer counts', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    login(window('5-hour window', 1, EARLIER));
    expect(models(walkOf(chain, NOW).routes)[0]).toBe('anthropic:claude-opus-5-5');
    login(window('5-hour window', 1, LATER));
    expect(models(walkOf(chain, NOW).routes)[0]).toBe('openrouter:anthropic/claude-opus-5-5');
    expect(models(walkOf(chain, Date.parse(LATER) + 1).routes)[0]).toBe('anthropic:claude-opus-5-5');
  });

  test('a window with no reset time holds for an hour after it was read, never for good; a fresh reading holds again', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    const hour = 3_600_000;
    login(window('5-hour window', 1, null));
    expect(holdOf(opus(cfg), NOW + hour - 1000)).toEqual({ reason: '5-hour window 100%', until: null });
    expect(holdOf(opus(cfg), NOW + hour + 1000)).toBeNull();
    expect(models(walkOf(chain, NOW + hour + 1000).routes)[0]).toBe('anthropic:claude-opus-5-5');
    mergeUsage(LOGIN, { windows: [window('5-hour window', 1, null)], note: null, at: new Date(NOW + 2 * hour).toISOString() });
    expect(holdOf(opus(cfg), NOW + 2 * hour + 1000)?.reason).toBe('5-hour window 100%');
  });

  test('a window with a reset time keeps holding until that reset, however old the reading', () => {
    const cfg = setup();
    login(window('Weekly', 1, LATER));
    expect(holdOf(opus(cfg), Date.parse(LATER) - 1000)).toEqual({ reason: 'Weekly 100%', until: LATER });
  });
});

describe('a request names the models it skipped because they were held, and what holds each', () => {
  test('a full usage window is a limit until its reset, a window with no reset names no time, and nothing is named while every model is free', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    expect(walkOf(chain, NOW)).toEqual({ routes: chain, held: [] });
    login(window('5-hour window', 0.96));
    const walk = walkOf(chain, NOW);
    expect(models(walk.routes)).toEqual(['openrouter:anthropic/claude-opus-5-5']);
    expect(walk.held).toEqual([
      { connection: LOGIN, model: 'claude-opus-5-5', until: Date.parse(LATER), kind: 'limit' },
      { connection: LOGIN, model: 'claude-fable-5-1', until: Date.parse(LATER), kind: 'limit' },
    ]);
    login(window('5-hour window', 0.96, null));
    expect(walkOf(chain, NOW).held.map((one) => [one.model, one.until, one.kind])).toEqual([
      ['claude-opus-5-5', null, 'limit'],
      ['claude-fable-5-1', null, 'limit'],
    ]);
  });

  test('a refused token asks for a sign-in, a 402 or 429 is a limit, any other refusal an error, a used-up plan a limit until its reset, and the model tried anyway is never named', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    const [first, fable, routed] = chain as [Route, Route, Route];
    noteRefused(fable, 401, new Headers({ 'retry-after': '30' }), routed, NOW);
    noteRefused(routed, 402, new Headers(), undefined, NOW);
    expect(walkOf(chain, NOW)).toEqual({
      routes: [first],
      held: [
        { connection: LOGIN, model: 'claude-fable-5-1', until: NOW + 30_000, kind: 'sign-in' },
        { connection: connectionId('openrouter'), model: 'anthropic/claude-opus-5-5', until: NOW + 60_000, kind: 'limit' },
      ],
    });
    noteRefused(first, 503, new Headers(), fable, NOW);
    noteOverLimit(fable, NOW + 7_200_000, NOW);
    const walk = walkOf(chain, NOW + 1);
    expect(walk.routes).toEqual([first]);
    expect(walk.held.map((one) => [one.model, one.until, one.kind])).toEqual([
      ['claude-fable-5-1', NOW + 7_200_000, 'limit'],
      ['anthropic/claude-opus-5-5', NOW + 60_000, 'limit'],
    ]);
    expect(walkOf([fable, first], NOW + 1).held).toEqual([{ connection: LOGIN, model: 'claude-opus-5-5', until: NOW + 60_000, kind: 'error' }]);
  });

  test('a huge retry-after or reset holds a model for 7 days at most and never breaks the chain', () => {
    const cfg = setup();
    const chain = chainOf(opus(cfg), cfg, 'claude-opus-5-5');
    const [first, fable, routed] = chain as [Route, Route, Route];
    const week = NOW + 7 * 24 * 60 * 60_000;
    expect(() => { noteRefused(first, 429, new Headers({ 'retry-after': '1e14' }), fable, NOW); }).not.toThrow();
    expect(() => { noteRefused(fable, 429, new Headers({ 'anthropic-ratelimit-unified-reset': '1e14' }), routed, NOW); }).not.toThrow();
    expect(walkOf(chain, NOW)).toEqual({
      routes: [routed],
      held: [
        { connection: LOGIN, model: 'claude-opus-5-5', until: week, kind: 'limit' },
        { connection: LOGIN, model: 'claude-fable-5-1', until: week, kind: 'limit' },
      ],
    });
    expect(holdOf(first, NOW)?.until).toBe(new Date(week).toISOString());
  });
});

interface Fake {
  base: string;
  models: string[];
  answer: (model: string, res: ServerResponse) => void;
}

async function fake(answer: Fake['answer']): Promise<Fake> {
  const box: Fake = { base: '', models: [], answer };
  box.base = await listen(
    readingServer((req, body, res) => {
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[]}');
        return;
      }
      const model = String((JSON.parse(body) as { model?: unknown }).model);
      box.models.push(model);
      box.answer(model, res);
    }),
  );
  return box;
}

const stream = (res: ServerResponse, from: string): void => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(`event: message_start\ndata: {"type":"message_start","from":"${from}"}\n\n`);
};

const revoked = (res: ServerResponse): void => {
  res.writeHead(401, { 'content-type': 'application/json' });
  res.end('{"type":"error","error":{"type":"authentication_error","message":"OAuth token has been revoked"}}');
};

const limited = (res: ServerResponse): void => {
  res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '120', 'anthropic-ratelimit-unified-status': 'rejected' });
  res.end('{"type":"error","error":{"type":"rate_limit_error","message":"weekly limit reached"}}');
};

let anthropic: Fake;
let openrouter: Fake;
let base = '';
let cfg: ModelSetup;
let openrouterDown = false;

beforeAll(async () => {
  anthropic = await fake((model, res) => {
    if (model === 'claude-opus-5-5') limited(res);
    else if (model === 'claude-revoked-1') revoked(res);
    else stream(res, 'anthropic');
  });
  openrouter = await fake((_model, res) => {
    if (openrouterDown) limited(res);
    else stream(res, 'openrouter');
  });
  const deps: GatewayDeps = { setup: () => cfg, identify: (key) => key === 'mk_ok', anthropicBase: anthropic.base, openrouterBase: openrouter.base };
  base = await startGateway(deps);
});

afterAll(closeServers);

const ask = (model: string): Promise<Response> =>
  askGateway(base, { model, max_tokens: 8, stream: true, messages: [{ role: 'user', content: 'hi' }] }, { authorization: 'Bearer sk-ant-oat-login' });

describe('a real limit answer moves the request to the next model', () => {
  beforeEach(() => {
    cfg = { ...setup(), fallbacks: [{ connection: connectionId('openrouter'), model: 'anthropic/claude-opus-5-5' }] };
    anthropic.models.length = 0;
    openrouter.models.length = 0;
    openrouterDown = false;
  });

  test('a 429 from the first model is never shown: the same request is answered by the fallback, and the first model rests until its retry time', async () => {
    const first = await ask('claude-opus-5-5');
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('"from":"openrouter"');
    expect(anthropic.models).toEqual(['claude-opus-5-5']);
    expect(openrouter.models).toEqual(['anthropic/claude-opus-5-5']);

    const second = await ask('claude-opus-5-5');
    expect(await second.text()).toContain('"from":"openrouter"');
    expect(anthropic.models).toEqual(['claude-opus-5-5']);
    expect(holdOf(opus(cfg))?.reason).toBe('answered 429');
  });

  test('when the last model also answers 429, Claude Code gets that answer as it was', async () => {
    openrouterDown = true;
    const res = await ask('claude-opus-5-5');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('120');
    expect(await res.text()).toContain('rate_limit_error');
    expect(anthropic.models).toEqual(['claude-opus-5-5']);
    expect(openrouter.models).toEqual(['anthropic/claude-opus-5-5']);
  });

  test('a Claude subscription Anthropic refuses hands the request to the next model, and only a last model shows the 403', async () => {
    cfg = { ...cfg, primary: { connection: LOGIN, model: 'claude-revoked-1' } };
    const first = await ask('claude-revoked-1');
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('"from":"openrouter"');
    expect(anthropic.models).toEqual(['claude-revoked-1']);
    const refused: Route = { connection: conn(cfg, 'anthropic'), model: 'claude-revoked-1' };
    expect(holdOf(refused)?.reason).toBe('token refused, sign in again');
    expect(await (await ask('claude-revoked-1')).text()).toContain('"from":"openrouter"');
    expect(anthropic.models).toEqual(['claude-revoked-1']);
    cfg = { ...cfg, fallbacks: [] };
    const alone = await ask('claude-revoked-1');
    expect(alone.status).toBe(403);
    expect(((await alone.json()) as { error: { message: string } }).error.message).toBe('Anthropic refused the Claude subscription anthropic: sign in again on the Gateway page');
  });

  test('a model that answers is used as it is, and nothing else is asked', async () => {
    const res = await ask('claude-fable-5-1');
    expect(await res.text()).toContain('"from":"anthropic"');
    expect(anthropic.models).toEqual(['claude-fable-5-1']);
    expect(openrouter.models).toEqual([]);
  });
});
