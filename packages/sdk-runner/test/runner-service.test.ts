import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runnerLine, type RunnerSetup } from '@metro-labs/core/runner-link';
import { keyMatches, setupEnv, startRunnerService, type RunnerService } from '../src/runner-service.ts';

const KEY = 'mrk_runner_service_test_key_000000000000000000';
const PORT = 10000 + Math.floor(Math.random() * 19000);
const ROOT = mkdtempSync(join(tmpdir(), 'metro-runner-service-'));
const SESSION = 'sess-0001-abcd';

const CHILD = `
const { appendFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const root = process.env.TEST_ROOT;
const rl = require('node:readline').createInterface({ input: process.stdin });
const out = (v) => process.stdout.write(JSON.stringify(v) + '\\n');
out({ t: 'env', model: process.env.METRO_RUNNER_MODEL ?? null, mode: process.env.METRO_RUNNER_PERMISSION_MODE, prompt: process.env.METRO_RUNNER_PROMPT ?? null });
rl.on('line', (line) => {
  const v = JSON.parse(line);
  if (v.t === 'turn') {
    appendFileSync(join(root, '${SESSION}.jsonl'), '{"type":"user"}\\n');
    mkdirSync(join(root, '${SESSION}', 'subagents'), { recursive: true });
    appendFileSync(join(root, '${SESSION}', 'subagents', 'agent-w1.jsonl'), '{"type":"worker"}\\n');
    out({ t: 'session', id: '${SESSION}' });
  }
  if (v.t === 'end') process.exit(3);
  out({ t: 'echo', line: v });
});
rl.on('close', () => { out({ t: 'eof' }); process.exit(0); });
process.on('SIGTERM', () => { out({ t: 'term' }); process.exit(143); });
process.stderr.write('metro chat: started\\n');
`;

const started: ChildProcessWithoutNullStreams[] = [];
let service: RunnerService;

beforeAll(() => {
  mkdirSync(ROOT, { recursive: true });
  service = startRunnerService({
    port: PORT,
    hostname: '127.0.0.1',
    key: KEY,
    start: (setup: RunnerSetup) => {
      const child = spawn(process.execPath, ['-e', CHILD], { env: { ...setupEnv(process.env, setup), TEST_ROOT: ROOT }, stdio: ['pipe', 'pipe', 'pipe'] });
      started.push(child);
      return child;
    },
    signal: (child, signal) => { child.kill(signal); },
    transcripts: ROOT,
  });
});

afterAll(async () => {
  await service.stop();
  for (const child of started) child.kill('SIGKILL');
  rmSync(ROOT, { recursive: true, force: true });
});

interface Socket {
  ws: WebSocket;
  got: Record<string, unknown>[];
  closed: Promise<number>;
}

function connect(key = KEY): Promise<Socket> {
  const ws = new WebSocket(`ws://127.0.0.1:${String(PORT)}/chat`, { headers: { authorization: `Bearer ${key}` } } as never);
  const got: Record<string, unknown>[] = [];
  ws.onmessage = (event) => { got.push(JSON.parse(String(event.data)) as Record<string, unknown>); };
  const closed = new Promise<number>((resolve) => { ws.onclose = (event) => { resolve(event.code); }; });
  return new Promise((resolve, reject) => {
    ws.onopen = () => { resolve({ ws, got, closed }); };
    ws.onerror = () => { reject(new Error('refused')); };
  });
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const setup = runnerLine('setup', { model: 'claude-test', models: ['a', 'b'], mode: 'bypass', prompt: 'Be kind.' });

describe('the runner service', () => {
  test('refuses a WebSocket without the runner key, and anything but its one path', async () => {
    expect(keyMatches(`Bearer ${KEY}`, KEY)).toBe(true);
    expect(keyMatches('Bearer nope', KEY)).toBe(false);
    expect(keyMatches(null, KEY)).toBe(false);
    await expect(connect('mrk_wrong')).rejects.toThrow('refused');
    expect((await fetch(`http://127.0.0.1:${String(PORT)}/chat`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${String(PORT)}/other`, { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(404);
    expect(await (await fetch(`http://127.0.0.1:${String(PORT)}/health`)).text()).toBe('ok');
  });

  test('starts one chat process per socket with the setup, passes lines both ways unchanged and says how it ended', async () => {
    const s = await connect();
    s.ws.send(setup);
    await until(() => s.got.some((line) => line.t === 'env'), 'the process');
    expect(s.got.find((line) => line.t === 'env')).toEqual({ t: 'env', model: 'claude-test', mode: 'bypass', prompt: 'Be kind.' });
    s.ws.send(JSON.stringify({ t: 'answer', id: 'abcde', allow: true }));
    await until(() => s.got.some((line) => line.t === 'echo'), 'the echo');
    expect(s.got.find((line) => line.t === 'echo')).toEqual({ t: 'echo', line: { t: 'answer', id: 'abcde', allow: true } });
    expect(s.got.some((line) => line.t === 'runner.stderr' && String(line.text).includes('metro chat: started'))).toBe(true);
    s.ws.send(JSON.stringify({ t: 'end' }));
    expect(await s.closed).toBe(1000);
    expect(s.got.at(-1)).toEqual({ t: 'runner.exit', code: 3 });
  });

  test("sends the new lines of the process's session transcripts, and starts again where Metro says", async () => {
    const s = await connect();
    s.ws.send(setup);
    s.ws.send(JSON.stringify({ t: 'turn', id: 'msg00000001', prompt: 'hi' }));
    await until(() => s.got.some((line) => line.t === 'session'), 'the session');
    s.ws.send(runnerLine('resend', { path: `${SESSION}.jsonl`, from: 0 }));
    appendFileSync(join(ROOT, `${SESSION}.jsonl`), '{"type":"assistant"}\n');
    s.ws.send(runnerLine('eof'));
    await s.closed;
    const chunks = s.got.filter((line) => line.t === 'runner.transcript');
    const text = (path: string): string => chunks.filter((line) => line.path === path).map((line) => Buffer.from(String(line.data), 'base64').toString('utf8')).join('');
    expect(text(`${SESSION}.jsonl`)).toStartWith('{"type":"user"}\n');
    expect(text(`${SESSION}.jsonl`)).toContain('{"type":"assistant"}\n');
    expect(text(`${SESSION}/subagents/agent-w1.jsonl`)).toBe('{"type":"worker"}\n');
    expect(chunks.every((line) => typeof line.offset === 'number')).toBe(true);
    expect(s.got.at(-1)).toEqual({ t: 'runner.exit', code: 0 });
  });

  test('a socket that closes ends its process, and a first message that is not the setup closes the socket', async () => {
    const s = await connect();
    s.ws.send(setup);
    await until(() => s.got.some((line) => line.t === 'env'), 'the process');
    const child = started.at(-1);
    s.ws.close();
    await until(() => child?.exitCode !== null || child.signalCode !== null, 'the process to end');
    const bad = await connect();
    bad.ws.send(JSON.stringify({ t: 'turn', prompt: 'hi' }));
    expect(await bad.closed).toBe(1008);
  });

  test('the setup becomes the process environment, and an older value never leaks into a process that has none', () => {
    const env = setupEnv({ PATH: '/bin', METRO_RUNNER_MODEL: 'old', METRO_RUNNER_PROMPT: 'old' }, { model: null, models: [], mode: 'auto', prompt: null });
    expect(env).toEqual({ PATH: '/bin', METRO_RUNNER_PERMISSION_MODE: 'auto' });
  });

  test("a Codex or agy setup names the chat's model and effort, and a Claude Code process after it gets neither", () => {
    const codex = setupEnv({ PATH: '/bin' }, { model: null, models: [], mode: 'auto', prompt: null, runtime: { name: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' }, effort: 'high' } });
    expect(codex).toEqual({ PATH: '/bin', METRO_RUNNER_PERMISSION_MODE: 'auto', METRO_RUNNER_PICK: 'connCodex01/gpt-x', METRO_RUNNER_EFFORT: 'high' });
    expect(setupEnv(codex, { model: null, models: [], mode: 'auto', prompt: null })).toEqual({ PATH: '/bin', METRO_RUNNER_PERMISSION_MODE: 'auto' });
    const agy = setupEnv(codex, { model: null, models: [], mode: 'auto', prompt: null, runtime: { name: 'agy', pick: { connection: 'connGemini1', model: 'gemini-4-neon-high' } } });
    expect(agy).toEqual({ PATH: '/bin', METRO_RUNNER_PERMISSION_MODE: 'auto', METRO_RUNNER_PICK: 'connGemini1/gemini-4-neon-high' });
  });
});
