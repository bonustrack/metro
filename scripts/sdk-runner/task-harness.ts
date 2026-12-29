import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '../../packages/core/src/is-record.js';
import { asLine } from '../../packages/core/src/lines.js';
import { publishEvent } from '../../packages/core/src/events.js';
import { setKeyMap } from '../../apps/daemon/src/agents/keys.js';
import { setAgentMap, setAllowlistMap } from '../../apps/daemon/src/agents/map.js';
import { createMetroMcp } from '../../apps/daemon/src/mcp/index.js';
import { setTrainCallBackend } from '../../apps/daemon/src/stations/train-call.js';
import { Activity } from '../../packages/sdk-runner/src/activity.js';
import { startAgent, type AppHooks, type RunningAgent } from '../../packages/sdk-runner/src/app.js';
import { runnerConfig } from '../../packages/sdk-runner/src/config.js';
import { TaskUpstream, listen } from './task-upstream.js';

export const ROOT = process.env.TASK_FIXTURE_ROOT ?? '';
assert.ok(ROOT.startsWith('/tmp/metro-tasks-'), 'Run tasks.ts to isolate every fixture path');
for (const key of ['HOME', 'METRO_STATE_DIR', 'METRO_AGENTS_DIR', 'CLAUDE_CONFIG_DIR', 'METRO_TRAINS_DIR', 'METRO_RUNTIME_STORE', 'METRO_RUNNER_STORE', 'TMPDIR'])
  assert.ok(process.env[key]?.startsWith(`${ROOT}/`), `Fixture isolation: ${key}`);
assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
assert.equal(process.env.ANTHROPIC_AUTH_TOKEN, undefined);
assert.ok(process.env.PATH?.startsWith(`${ROOT}/bin:`));
assert.equal(readFileSync(join(ROOT, 'bin', 'tmux'), 'utf8'), '#!/bin/sh\nexit 1\n');

const AGENT = 'fixture0001';
const ACCOUNT = 'fixture0002';
const KEY = `mk_${randomUUID()}`;
export const LINE = `metro://telegram-bot/${ACCOUNT}/111`;
const FROM = `metro://telegram-bot/${ACCOUNT}/user/111`;
const agentDir = join(ROOT, 'agents');
const claudeDir = join(ROOT, 'claude');
const home = join(ROOT, 'home');
writeFileSync(join(agentDir, 'claude-setup.json'), JSON.stringify({ runner: 'sdk' }));
writeFileSync(join(agentDir, 'agent.json'), JSON.stringify({ version: 1, id: AGENT, key: KEY, stations: [] }));
const guard = fileURLToPath(new URL('../../packages/cli/hooks/guard.mjs', import.meta.url));
writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `node ${JSON.stringify(guard)}` }] }] } }));
mkdirSync(join(home, '.metro'), { recursive: true });
setKeyMap([{ key: KEY, agentId: AGENT }]);
setAgentMap({ [`telegram-bot/${ACCOUNT}`]: AGENT }, { [AGENT]: 'Fixture owner' });
setAllowlistMap({ [`telegram-bot/${ACCOUNT}`]: ['111'] });
export const train: { action: string; args: Record<string, unknown>; at: number; completedAt: number | null }[] = [];
setTrainCallBackend((_name, action, args) => {
  const call = { action, args: args as Record<string, unknown>, at: Date.now(), completedAt: null as number | null };
  train.push(call);
  const id = train.length;
  call.completedAt = Date.now();
  return Promise.resolve({ result: { messageId: `fixture-out-${id}` } });
});
export const upstream = new TaskUpstream();
await upstream.start();
const mcp = await createMetroMcp();
mcp.startInbound();
const http = createServer((req, res) => {
  mcp.httpHandler(req, res).catch((err: unknown) => {
    process.stderr.write(`Fixture MCP failure: ${String(err)}\n`);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});
const base = await listen(http);
const cfg = runnerConfig({
  ...process.env, METRO_RUNNER_MCP_URL: `${base}/mcp`, METRO_AGENT_KEY: KEY,
  METRO_RUNNER_MODEL: 'claude-opus-5-5', METRO_RUNNER_STATE: join(ROOT, 'session.json'), METRO_RUNNER_PERMISSION_MODE: 'bypass',
}, home);
const env = { ...process.env, ANTHROPIC_BASE_URL: upstream.base, ANTHROPIC_API_KEY: 'fixture-not-a-live-key', ENABLE_TOOL_SEARCH: 'false' };
export const events: Record<string, unknown>[] = [];
export const timedEvents: { at: number; message: Record<string, unknown> }[] = [];
let failure: unknown;
export let activity = new Activity(join(home, '.metro', 'agent-status.json'));
export let agent: RunningAgent;
const observe: NonNullable<AppHooks['observe']> = (message) => {
  const observed = { ...message };
  events.push(observed);
  timedEvents.push({ at: Date.now(), message: observed });
};

export async function boot(): Promise<void> {
  failure = undefined;
  activity = new Activity(join(home, '.metro', 'agent-status.json'));
  agent = await startAgent(cfg, {
    activity, env, compactAt: 10_000_000, observe,
    lost: (reason) => { failure = new Error(reason); },
  });
  agent.done.catch((err: unknown) => { failure = err; });
  await until('SDK initialized', () => activity.snapshot().mainPhase === 'idle');
}

export async function until(label: string, check: () => boolean, timeout = 30_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (failure !== undefined) throw failure;
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}; activity=${JSON.stringify(activity.snapshot())}; upstream=${upstream.seen.map((r) => r.text.slice(0, 100)).join('|')}`);
    await Bun.sleep(20);
  }
}

export async function idle(): Promise<void> {
  await until('main idle with empty input queue', () => activity.snapshot().mainPhase === 'idle' && activity.snapshot().pending === 0);
  await Bun.sleep(80);
}

export const report = (check: string, data: Record<string, unknown> = {}): void => {
  process.stdout.write(`${JSON.stringify({ check, ...data })}\n`);
};

export function chat(text: string): void {
  publishEvent({ id: randomUUID(), ts: new Date().toISOString(), station: 'telegram-bot', line: asLine(LINE), from: asLine(FROM), to: asLine(LINE),
    messageId: `fixture-in-${randomUUID()}`, text, event: { type: 'msg' }, isPrivate: true, senderVerified: true });
}

export const sent = (text: string): number => train.filter((call) => call.action === 'send' && call.args.text === text).length;
export function toolEvents(text: string): { at: number; resultAt: number | null; result: unknown }[] {
  return timedEvents.flatMap(({ at, message }) => {
    if (message.type !== 'assistant' || message.parent_tool_use_id !== null || !isRecord(message.message) || !Array.isArray(message.message.content)) return [];
    return message.message.content.flatMap((block: unknown) => {
      if (!isRecord(block) || block.type !== 'tool_use' || !isRecord(block.input) || block.input.text !== text) return [];
      const result = timedEvents.find(({ message: candidate }) => {
        if (candidate.parent_tool_use_id !== null || candidate.type !== 'user' || !isRecord(candidate.message) || !Array.isArray(candidate.message.content)) return false;
        return candidate.message.content.some((part: unknown) => isRecord(part) && part.type === 'tool_result' && part.tool_use_id === block.id);
      });
      return [{ at, resultAt: result?.at ?? null, result: result?.message ?? null }];
    });
  });
}

export async function close(): Promise<void> {
  await agent?.stop();
  await agent?.done.catch((err: unknown) => { process.stderr.write(`SDK stopped: ${String(err)}\n`); });
  http.closeAllConnections();
  http.close();
  upstream.close();
}
