import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { ServerResponse } from 'node:http';
import { resetGatewayState, type GatewayDeps } from '@metro-labs/inference/gateway';
import { holdOf } from '@metro-labs/inference/fallback';
import { routeModels, type Chain, type Connection, type ModelSetup, type Provider } from '@metro-labs/inference/model-config';
import { askGateway, closeServers, listen, readingServer, startGateway } from './gateway-fixture.ts';
import { codexAccess, makeConnection } from './model-fixture.ts';
import { HELPER_HEADERS, helperTurn } from './compaction-fixture.ts';

interface Seen {
  model: string;
  effort: string | null;
}

const BUSY = 'claude-busy-5';
const codexEvents = [
  { type: 'response.created', response: { id: 'resp_1' } },
  { type: 'response.completed', response: { id: 'resp_1', usage: { input_tokens: 5, output_tokens: 1 } } },
];

function answer(url: string, model: string, key: string, res: ServerResponse): void {
  if (model === BUSY && key !== 'sk-ant-two') {
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '120' }).end('{"type":"error","error":{"type":"rate_limit_error","message":"limit"}}');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  if (url === '/responses') for (const event of codexEvents) res.write(`data: ${JSON.stringify(event)}\n\n`);
  else res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
  res.end();
}

const PROVIDERS: Provider[] = ['anthropic', 'openrouter', 'codex'];
const seen = new Map<Provider, Seen[]>(PROVIDERS.map((provider) => [provider, []]));
const keys: string[] = [];
let base = '';
let namedBase = '';
let cfg: ModelSetup;

const claude = makeConnection('anthropic', { apiKey: 'sk-ant-key', label: 'Claude one' });
const claudeTwo = makeConnection('anthropic', { id: 'cn-anthropic-2', apiKey: 'sk-ant-two', label: 'Claude two' });
const openrouter = makeConnection('openrouter', { apiKey: 'or-key' });
const codex = makeConnection('codex', { codex: codexAccess() });

const step = (connection: Connection, model: string): { connection: string; model: string } => ({ connection: connection.id, model });

function setup(connections: Connection[], fallbacks: ModelSetup['fallbacks'] = [], helpers: Chain | null = null): ModelSetup {
  return { primary: step(codex, 'gpt-6.3-astra'), fallbacks, connections: [codex, ...connections], source: 'organization', helpers };
}

const seenBy = (provider: Provider): Seen[] => seen.get(provider) ?? [];
const modelsSeen = (provider: Provider): string[] => seenBy(provider).map((one) => one.model);
const worker = (model: string): Promise<Response> => askGateway(base, helperTurn(model), HELPER_HEADERS);
const mainTurn = (model: string): Record<string, unknown> => ({ ...helperTurn(model), system: [{ type: 'text', text: 'You are the main thread.' }] });

async function served(res: Promise<Response>): Promise<void> {
  const answered = await res;
  expect(answered.status).toBe(200);
  await answered.text();
}

async function refused(res: Promise<Response>): Promise<string> {
  const answered = await res;
  expect(answered.status).toBe(400);
  const body = (await answered.json()) as { error: { type: string; message: string } };
  expect(body.error.type).toBe('invalid_request_error');
  return body.error.message;
}

beforeAll(async () => {
  const bases = new Map<Provider, string>();
  for (const provider of PROVIDERS) {
    bases.set(
      provider,
      await listen(
        readingServer((req, text, res) => {
          const body = JSON.parse(text) as { model?: string; output_config?: { effort?: string }; reasoning?: { effort?: string } };
          const model = String(body.model);
          seenBy(provider).push({ model, effort: body.output_config?.effort ?? body.reasoning?.effort ?? null });
          const key = String(req.headers['x-api-key'] ?? '');
          keys.push(key);
          answer(req.url ?? '', model, key, res);
        }),
      ),
    );
  }
  const deps: GatewayDeps = {
    setup: () => cfg,
    identify: (key) => key === 'mk_ok',
    anthropicBase: bases.get('anthropic'),
    openrouterBase: bases.get('openrouter'),
    codex: { base: bases.get('codex') ?? '', refresh: () => Promise.resolve(null) },
  };
  base = await startGateway(deps);
  namedBase = await startGateway({ ...deps, named: true });
});

afterAll(closeServers);

beforeEach(() => {
  resetGatewayState();
  for (const held of seen.values()) held.length = 0;
  keys.length = 0;
});

describe('a worker that asks for a model', () => {
  test('a Claude model goes to the Claude account of the route, at the worker effort, and the main thread keeps its model', async () => {
    cfg = setup([claude], [step(claude, 'claude-opus-5-5')]);
    await served(worker('claude-sonnet-5-5'));
    expect(seenBy('anthropic')).toEqual([{ model: 'claude-sonnet-5-5', effort: 'max' }]);
    expect(modelsSeen('codex')).toEqual([]);
    await served(askGateway(base, mainTurn('claude-sonnet-5-5')));
    expect(modelsSeen('codex')).toEqual(['gpt-6.3-astra']);
  });

  test('a worker on the main model keeps the route, and the helper models when the route has them', async () => {
    cfg = setup([claude, openrouter], [step(claude, 'claude-opus-5-5')]);
    await served(worker('codex:gpt-6.3-astra'));
    expect(modelsSeen('codex')).toEqual(['gpt-6.3-astra']);
    cfg = setup([claude, openrouter], [], { primary: step(openrouter, 'openai/gpt-5.2'), fallbacks: [] });
    await served(worker('codex:gpt-6.3-astra'));
    expect(modelsSeen('openrouter')).toEqual(['openai/gpt-5.2']);
  });

  test('a route model named with its provider wins over the helper models', async () => {
    cfg = setup([claude, openrouter], [step(openrouter, 'openai/gpt-5.2')], { primary: step(claude, 'claude-haiku-4-5'), fallbacks: [] });
    await served(worker('openrouter:qwen/qwen3'));
    expect(modelsSeen('openrouter')).toEqual(['qwen/qwen3']);
    expect(modelsSeen('anthropic')).toEqual([]);
  });

  test('a model no account of the route runs is refused with a clear sentence, and nothing is sent', async () => {
    cfg = setup([openrouter], [step(openrouter, 'openai/gpt-5.2')]);
    const message = await refused(worker('claude-opus-5-5'));
    expect(message).toContain('this worker asked for the model claude-opus-5-5, but no account');
    expect(message).toContain('No other model answered in its place.');
    expect(await refused(worker('routeway:deepseek/deepseek-v4'))).toContain('routeway:deepseek/deepseek-v4');
    for (const provider of PROVIDERS) expect(seenBy(provider)).toEqual([]);
  });

  test('a signed-out account is refused with its reason', async () => {
    const signedOut = makeConnection('anthropic', { label: 'Claude one' });
    cfg = setup([signedOut], [step(signedOut, 'claude-opus-5-5')]);
    expect(await refused(worker('claude-opus-5-5'))).toContain('cannot answer now (Claude one: ');
    expect(seenBy('anthropic')).toEqual([]);
  });

  test('the same model on a second Claude account answers when the first is at its limit, and never another model', async () => {
    cfg = setup([claude, claudeTwo], [step(claude, 'claude-opus-5-5'), step(claudeTwo, 'claude-opus-5-5')]);
    await served(worker(BUSY));
    expect(modelsSeen('anthropic')).toEqual([BUSY, BUSY]);
    expect(keys).toEqual(['sk-ant-key', 'sk-ant-two']);
    expect(modelsSeen('codex')).toEqual([]);
  });

  test('a model at its limit on every account gives the worker an error, holds it, and no other model answers', async () => {
    cfg = setup([claude], [step(claude, 'claude-opus-5-5')]);
    const message = await refused(worker(BUSY));
    expect(message).toBe(`metro gateway: Claude one is at its limit for now. Try again later, or start the worker with another model, or with none to use the default one (${BUSY} answered 429). No other model answered in its place.`);
    expect(holdOf({ connection: claude, model: BUSY })?.reason).toBe('answered 429');
    expect(modelsSeen('codex')).toEqual([]);
  });

  test('a chore of a worker and every main thread request keep the route as before', async () => {
    cfg = setup([claude]);
    const chore = { ...helperTurn('claude-haiku-4-5'), thinking: { type: 'disabled' } };
    await served(askGateway(base, chore, HELPER_HEADERS));
    await served(askGateway(base, { ...helperTurn('claude-haiku-4-5'), tools: [] }, HELPER_HEADERS));
    await served(askGateway(base, mainTurn('claude-opus-5-5')));
    expect(modelsSeen('codex')).toEqual(['gpt-6.3-astra', 'gpt-6.3-astra', 'gpt-6.3-astra']);
    expect(seenBy('anthropic')).toEqual([]);
  });

  test('an access key keeps naming the worker models of the route', async () => {
    cfg = setup([claude]);
    await served(askGateway(namedBase, helperTurn('metro-workers'), HELPER_HEADERS));
    expect(modelsSeen('codex')).toEqual(['gpt-6.3-astra']);
    expect(await refused(askGateway(namedBase, helperTurn('claude-opus-5-5'), HELPER_HEADERS))).toContain('Use the model "metro"');
  });
});

describe('a worker in a chat with a picked model', () => {
  const own = makeConnection('anthropic', { id: 'connClaude1', apiKey: 'sk-ant-key' });
  const router = makeConnection('openrouter', { id: 'connRouter1', apiKey: 'or-key' });
  const PICK = { 'x-metro-model': `${own.id}/claude-opus-5-9` };
  const picked = (model: string, pick: Record<string, string> = PICK): Promise<Response> => askGateway(base, helperTurn(model), { ...HELPER_HEADERS, ...pick });

  test('runs on the pick at the worker effort when it asks for no model, chores included', async () => {
    cfg = setup([own], [step(own, 'claude-opus-5-5')]);
    await served(picked('codex:gpt-6.3-astra'));
    await served(askGateway(base, { ...helperTurn('codex:gpt-6.3-astra'), tools: [] }, { ...HELPER_HEADERS, ...PICK }));
    expect(seenBy('anthropic')[0]).toEqual({ model: 'claude-opus-5-9', effort: 'max' });
    expect(modelsSeen('anthropic')).toEqual(['claude-opus-5-9', 'claude-opus-5-9']);
    expect(modelsSeen('codex')).toEqual([]);
  });

  test('keeps the model it asked for, before the worker models and the pick', async () => {
    cfg = setup([own, router], [step(own, 'claude-opus-5-5')], { primary: step(router, 'openai/gpt-5.2'), fallbacks: [] });
    await served(picked('claude-sonnet-5-5'));
    await served(picked('openrouter:qwen/qwen3'));
    expect(modelsSeen('anthropic')).toEqual(['claude-sonnet-5-5']);
    expect(modelsSeen('openrouter')).toEqual(['qwen/qwen3']);
    await served(picked('codex:gpt-6.3-astra'));
    expect(modelsSeen('openrouter')).toEqual(['qwen/qwen3', 'openai/gpt-5.2']);
  });

  test('is refused, and never moved to the pick, when the model it asked for cannot answer', async () => {
    cfg = setup([router], [step(router, 'openai/gpt-5.2')]);
    expect(await refused(picked('claude-sonnet-5-5', { 'x-metro-model': `${router.id}/qwen/qwen3` }))).toContain('this worker asked for the model claude-sonnet-5-5, but no account');
    for (const provider of PROVIDERS) expect(seenBy(provider)).toEqual([]);
  });
});

describe('the models of a route', () => {
  test('lists the main, backup and helper models once each, with their provider for every route but Anthropic', () => {
    const helpers = { primary: step(claude, 'claude-haiku-4-5'), fallbacks: [step(openrouter, 'openai/gpt-5.2')] };
    expect(routeModels(setup([claude, openrouter], [step(claude, 'claude-opus-5-5'), step(openrouter, 'openai/gpt-5.2'), step(openrouter, '')], helpers))).toEqual([
      'codex:gpt-6.3-astra',
      'claude-opus-5-5',
      'openrouter:openai/gpt-5.2',
      'claude-haiku-4-5',
    ]);
    expect(routeModels({ ...setup([]), primary: null })).toEqual([]);
  });
});
