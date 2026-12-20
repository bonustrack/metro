import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chainOf, chainStatus } from '@metro-labs/inference/fallback';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { GEMINI_AGY_ONLY, GEMINI_SIGN_IN, notReady, primaryRoute, setupNotReady, type ModelSetup } from '@metro-labs/inference/model-config';
import { HELPER_HEADERS, helperTurn } from './compaction-fixture.ts';
import { askGateway, closeServers, listen, readingServer, startGateway } from './gateway-fixture.ts';
import { connectionId, geminiAccess, makeConnection } from './model-fixture.ts';

const seen: string[] = [];
let base = '';
let setup: ModelSetup;

const gemini = makeConnection('gemini', { id: 'connGemini1', gemini: geminiAccess() });
const openrouter = makeConnection('openrouter', { apiKey: 'or-key' });
const geminiStep = { connection: gemini.id, model: 'gemini-4-neon' };
const openrouterStep = { connection: connectionId('openrouter'), model: 'openai/gpt-6' };

async function refused(res: Promise<Response>): Promise<string> {
  const answered = await res;
  expect(answered.status).toBe(400);
  return ((await answered.json()) as { error: { message: string } }).error.message;
}

beforeAll(async () => {
  const upstream = await listen(
    readingServer((req, _text, res) => {
      seen.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"type":"message","content":[]}');
    }),
  );
  base = await startGateway({ setup: () => setup, identify: (key) => key === 'mk_ok', openrouterBase: upstream });
});

afterAll(closeServers);

beforeEach(() => {
  resetGatewayState();
  seen.length = 0;
  setup = { primary: openrouterStep, fallbacks: [geminiStep], connections: [openrouter, gemini], source: 'organization' };
});

describe('a Gemini model on the Claude Code path', () => {
  test('answers only through agy: the route, a chat pick and a worker each get the reason and nothing goes upstream', async () => {
    const message = { max_tokens: 10, messages: [{ role: 'user', content: 'Hi' }] };
    expect(await refused(askGateway(base, { ...message, model: 'metro' }, { 'x-metro-model': `${gemini.id}/gemini-4-neon` }))).toContain(GEMINI_AGY_ONLY);
    expect(await refused(askGateway(base, helperTurn('gemini:gemini-4-neon'), HELPER_HEADERS))).toContain(GEMINI_AGY_ONLY);
    setup = { ...setup, primary: geminiStep, fallbacks: [] };
    expect(await refused(askGateway(base, { ...message, model: 'gemini:gemini-4-neon' }))).toBe(GEMINI_AGY_ONLY);
    expect(seen).toEqual([]);
  });

  test('is skipped as a backup, shows why on the chain, and stops the main session from starting', () => {
    const primary = primaryRoute(setup);
    if (primary === null) throw new Error('the route has no primary');
    expect(chainOf(primary, setup, 'metro').map((route) => route.connection.id)).toEqual([connectionId('openrouter')]);
    expect(chainStatus(setup).map((row) => row.hold?.reason ?? null)).toEqual([null, GEMINI_AGY_ONLY]);
    const route = { connection: gemini, model: 'gemini-4-neon' };
    expect(setupNotReady(route)).toBe(GEMINI_AGY_ONLY);
    expect(notReady({ ...route, connection: { ...gemini, gemini: null } })).toBe(GEMINI_SIGN_IN);
  });
});
