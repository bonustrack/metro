import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeModels } from '../../packages/inference/src/model-config.ts';
import { ChatSession } from '../../packages/sdk-runner/src/chat-session.ts';
import { turnOf } from '../../packages/sdk-runner/src/chat-request.ts';

const main = 'claude-opus-5-5';
const first = 'qwen/Qwen4:free';
const next = 'vendor/other-model';
const anthropic = 'an000000001';
const openrouter = 'or000000001';
const home = mkdtempSync(join(tmpdir(), 'metro-worker-models-'));
for (const key of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE|METRO_|SDK_RUNNER_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  HOME: home, TMPDIR: home, METRO_AGENTS_DIR: join(home, 'agents'), SDK_RUNNER_CHECK_ROUTE: 'scripted', SDK_RUNNER_CHECK_PORT: String(randomInt(10000, 29998)),
  SDK_RUNNER_CHECK_MODEL: main, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_GATEWAY_HINT_HEADERS: '1', ENABLE_TOOL_SEARCH: 'true',
});
const h = await import('./harness.ts');
assert(h.upstream !== null);
const seen = h.upstream.seen;
const pick = (id: string): string => `openrouter:${id}`;
const prompt = (id: string): string => `DELEGATE ON ${pick(id)}`;

function deliver(model: string, full = false): void {
  const extras = (lane: string, n: number) => Array.from({ length: full ? n : 0 }, (_, i) => ({ connection: openrouter, model: `vendor/${lane}-model-${String(i)}` }));
  h.deliver({
    route: {
      primary: { connection: anthropic, model: main }, fallbacks: [{ connection: openrouter, model }, ...extras('main', 7)],
      helpers: { primary: { connection: anthropic, model: 'claude-sonnet-5-5' }, fallbacks: extras('helper', 8) },
    },
    source: 'agent',
    connections: [
      { id: anthropic, provider: 'anthropic', label: 'Claude', credential: { apiKey: 'standin' } },
      { id: openrouter, provider: 'openrouter', label: 'OpenRouter', credential: { apiKey: 'standin' } },
    ],
  });
  h.cfg.routeModels = routeModels(h.deliveredSetup());
}

async function check(start: number, model: string, path: string, parent = main): Promise<void> {
  await h.until('the first main request', () => seen.length > start, 30_000);
  const listed = seen[start]?.workers ?? {};
  assert.equal(seen[start]?.model, parent);
  const type = listed[pick(model)];
  assert(type, `Missing ${pick(model)} from ${JSON.stringify(listed)}`);
  assert(listed['anthropic:claude-sonnet-5-5']);
  const workers = () => seen.slice(start).filter((row) => row.worker).map((row) => row.model);
  await h.until('the named worker upstream', () => workers().length > 0, 15_000);
  assert.deepEqual(workers(), [model]);
  h.say('verified', { path, parent, type, upstream: model });
}

async function persistent(): Promise<void> {
  const agent = await h.boot(10_000_000);
  try {
    h.chat(h.LESS, prompt(first));
    await check(0, first, 'agent');
    assert.equal(Object.keys(seen[0]?.workers ?? {}).length, 17);
    h.say('verified', { path: 'full route', listed: 17, workerListChars: seen[0]?.workerListChars });
    await h.until('worker completion', () => h.events.some((e) => e.kind === 'task_notification' && e.data.status === 'completed'), 15_000);
    await h.settled(500);
    deliver(next);
    await agent.runner.switchModel(main, h.cfg.routeModels);
    const start = seen.length;
    const at = h.now();
    h.chat(h.LESS, prompt(first));
    await h.until('the stale worker refusal', () => h.turnsSince(at) > 0, 15_000);
    assert(seen.slice(start).some((row) => row.workerDenied));
    assert(!seen.slice(start).some((row) => row.worker));
    h.say('verified', { path: 'live route change', staleWorkerRequests: 0 });
  } finally {
    await agent.stop();
  }
}

async function chat(model: string, resume: string | null): Promise<string> {
  const start = seen.length;
  let session = '';
  let idle = false;
  const chat = new ChatSession((line) => {
    if (line.t === 'session') session = line.id;
    if (line.t === 'idle') idle = true;
  }, undefined, { quietMs: 500 });
  const request = turnOf({ t: 'turn', id: 'msg', prompt: prompt(model), resume });
  assert(request !== null);
  const running = chat.run(h.cfg, request);
  try {
    await check(start, model, resume === null ? 'chat' : 'resumed chat');
    await h.until('chat idle', () => idle, 20_000);
    assert(session !== '');
    if (resume !== null) assert.equal(session, resume);
    else {
      const parent = 'claude-haiku-4-5-20251001';
      const mark = seen.length;
      idle = false;
      assert(chat.turn({ ...request, id: 'later', model: { connection: anthropic, model: parent } }));
      await check(mark, model, 'live chat model change', parent);
      await h.until('chat idle again', () => idle, 20_000);
    }
    return session;
  } finally {
    chat.end();
    await running;
  }
}

try {
  deliver(first, true);
  await persistent();
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: h.CLAUDE_DIR, ANTHROPIC_BASE_URL: `${h.BASE}/gateway`, ANTHROPIC_AUTH_TOKEN: h.cfg.key, ANTHROPIC_CUSTOM_HEADERS: `x-metro-key: ${h.cfg.key}` });
  deliver(first);
  const id = await chat(first, null);
  deliver(next);
  await chat(next, id);
} finally {
  h.close();
  rmSync(home, { recursive: true, force: true });
}
process.exit(0);
