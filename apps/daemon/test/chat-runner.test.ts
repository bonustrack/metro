import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunnerSetup, RuntimeSetup } from '@metro-labs/core/runner-link';
import { appendHomeAt } from '../src/agent-user/home-append.ts';
import { KEPT_MAX, RUNNER_KEPT_MAX } from '../src/chat/kept.ts';
import type { TurnInput } from '../src/chat/queue.ts';
import { RunnerSpawner, runnerUrlOf } from '../src/chat/runner-spawner.ts';
import { TranscriptSink } from '../src/chat/transcripts.ts';
import { setupEnv, startRunnerService, type RunnerService } from '../../../packages/sdk-runner/src/runner-service.ts';
import { ALICE, ALICE_ID, FakeChild, only, rig as makeRig, tick, until, type Rig } from './chat-rig.ts';

const SESSION = 'c2a0d3e4-2222-4333-8444-555566667777';
const KEY = 'mrk_chat_runner_test_key_0000000000000000000000';
const PORT = 10000 + Math.floor(Math.random() * 19000);
const DIR = mkdtempSync(join(tmpdir(), 'metro-chat-runner-'));
const RUNNER_ROOT = join(DIR, 'runner');
const BOX_ROOT = join(DIR, 'box');
const URL_FILE = join(DIR, 'metro-runner-url');

const CHILD = `
const { appendFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const root = process.env.TEST_ROOT;
const out = (v) => process.stdout.write(JSON.stringify(v) + '\\n');
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const v = JSON.parse(line);
  if (v.t === 'turn') {
    mkdirSync(root, { recursive: true });
    appendFileSync(join(root, '${SESSION}.jsonl'), JSON.stringify({ type: 'user', prompt: v.prompt }) + '\\n');
    out({ t: 'took', r: v.id });
    out({ t: 'session', id: '${SESSION}' });
    out({ t: 'part', r: v.id, n: 0, part: { type: 'text', text: 'model ' + process.env.METRO_RUNNER_MODEL + ', mode ' + process.env.METRO_RUNNER_PERMISSION_MODE + ', said ' + v.prompt } });
    out({ t: 'done', r: v.id, state: 'done', error: null });
    out({ t: 'idle' });
  }
  if (v.t === 'end') process.exit(0);
});
rl.on('close', () => process.exit(0));
process.on('SIGTERM', () => process.exit(143));
`;

const started: { child: ChildProcessWithoutNullStreams; setup: RunnerSetup }[] = [];
let service: RunnerService;
let model = 'claude-opus-5-5';

const setup = (): RunnerSetup => ({ model, models: [model], mode: 'auto', prompt: null });
const sink = (): TranscriptSink => new TranscriptSink(() => BOX_ROOT, (path, offset, bytes) => appendHomeAt(path, offset, bytes, null));
const spawner = (over: Partial<ConstructorParameters<typeof RunnerSpawner>[0]> = {}): RunnerSpawner => new RunnerSpawner({ key: () => KEY, setup, sink: sink(), urlFile: URL_FILE, ahead: false, ...over });

beforeAll(() => {
  writeFileSync(URL_FILE, `http://127.0.0.1:${String(PORT)}\n`);
  service = startRunnerService({
    port: PORT,
    hostname: '127.0.0.1',
    key: KEY,
    start: (given) => {
      const child = spawn(process.execPath, ['-e', CHILD], { env: { ...setupEnv(process.env, given), TEST_ROOT: RUNNER_ROOT }, stdio: ['pipe', 'pipe', 'pipe'] });
      started.push({ child, setup: given });
      return child;
    },
    signal: (child, signal) => { child.kill(signal); },
    transcripts: RUNNER_ROOT,
  });
});

afterAll(async () => {
  await service.stop();
  for (const { child } of started) child.kill('SIGKILL');
  rmSync(DIR, { recursive: true, force: true });
});

const rigs: Rig[] = [];
const fresh = (...args: Parameters<typeof makeRig>): Rig => {
  const made = makeRig(...args);
  rigs.push(made);
  return made;
};

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
  model = 'claude-opus-5-5';
});

const CODEX: RuntimeSetup = { name: 'codex', pick: { connection: 'connCodex01', model: 'gpt-x' } };

const input = (n: number, chat: string): TurnInput => ({ id: `msg0000000${String(n)}`, chat, author: ALICE_ID, prompt: `prompt ${String(n)}`, from: ALICE });

describe('the runner side of chat turns', () => {
  const runnerRig = (over: Parameters<typeof makeRig>[0] = {}): { made: Rig; remote: FakeChild[] } => {
    const remote: FakeChild[] = [];
    const made = fresh({
      runner: {
        spawn: () => {
          const child = new FakeChild();
          remote.push(child);
          return child;
        },
        takes: (given) => (given.chat.startsWith('run') ? CODEX : null),
      },
      ...over,
    });
    return { made, remote };
  };

  async function answered(child: FakeChild, first: TurnInput): Promise<void> {
    child.say({ t: 'took', r: first.id });
    child.say({ t: 'session', id: SESSION });
    child.say({ t: 'part', r: first.id, n: 0, part: { type: 'text', text: 'Done.' } });
    child.say({ t: 'done', r: first.id, state: 'done', error: null });
    child.say({ t: 'idle' });
    await tick(20);
  }

  const ended = (child: FakeChild): boolean => child.sent.some((line) => line.t === 'end');

  test('a chat the runner takes starts there and every other chat starts on the box, as before', async () => {
    const { made, remote } = runnerRig();
    made.turns.start(input(1, 'run0000001'));
    made.turns.start(input(2, 'chat0000001'));
    expect(remote).toHaveLength(1);
    expect(made.children).toHaveLength(1);
    expect(only(remote).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000001', prompt: 'prompt 1' });
    expect(only(made.children).sent[0]).toMatchObject({ t: 'turn', id: 'msg00000002', prompt: 'prompt 2' });
    await answered(only(remote), input(1, 'run0000001'));
    await until(() => made.posted.length === 1);
    expect(made.posted[0]?.chat).toBe('run0000001');
  });

  test('the runner keeps its own sessions, more of them and longer, without taking room from the box', async () => {
    const { made, remote } = runnerRig({ keepMs: 150, runnerKeepMs: 60_000 });
    for (let n = 0; n <= RUNNER_KEPT_MAX; n += 1) {
      const first = input(n, `run000000${String(n)}`);
      made.turns.start(first);
      await answered(only(remote, n), first);
    }
    for (let n = 0; n <= KEPT_MAX; n += 1) {
      const first = input(n + 10, `chat00000${String(n + 10)}`);
      made.turns.start(first);
      await answered(only(made.children, n), first);
    }
    expect(remote.map(ended)).toEqual([true, ...Array.from({ length: RUNNER_KEPT_MAX }, () => false)]);
    expect(made.children.map(ended)).toEqual([true, false, false]);
    await tick(250);
    expect(made.children.map(ended)).toEqual([true, true, true]);
    expect(remote.filter(ended)).toHaveLength(1);
  });

  test('a pid line from the runner is never used to signal processes on the box', async () => {
    const { made, remote } = runnerRig();
    made.turns.start(input(1, 'run0000001'));
    only(remote).say({ t: 'pid', pid: 900, group: 901 });
    await tick(5);
    made.turns.stop('msg00000001');
    await tick(45);
    expect(made.signals).toEqual([{ signal: 'SIGTERM', pids: null }]);
  });
});

describe('the remote spawner and the runner service', () => {
  test('a chat turn runs in the runner, with the setup in its env, and its transcript lands in the agent folder', async () => {
    const remote = spawner();
    const made = fresh({ runner: { spawn: () => remote.spawn(), takes: () => CODEX }, keepMs: 0, runnerKeepMs: 0 });
    made.turns.start(input(1, 'run0000001'));
    await until(() => made.posted.length === 1);
    expect(made.posted[0]?.reply.parts[0]).toMatchObject({ type: 'text', text: 'model claude-opus-5-5, mode auto, said prompt 1' });
    expect(made.children).toHaveLength(0);
    const copy = join(BOX_ROOT, `${SESSION}.jsonl`);
    await until(() => existsSync(copy) && readFileSync(copy, 'utf8') === readFileSync(join(RUNNER_ROOT, `${SESSION}.jsonl`), 'utf8'));
    await until(() => made.turns.liveCount() === 0);
    await until(() => service.live() === 0);
  });

  test('one process is started ahead and the next chat takes it, until the setup changes', async () => {
    const remote = spawner({ ahead: true });
    const before = started.length;
    const first = remote.spawn();
    await until(() => started.length === before + 2);
    const second = remote.spawn();
    await until(() => started.length === before + 3);
    expect(await second.opened).toBe(true);
    model = 'gpt-6.3-astra';
    const third = remote.spawn();
    await until(() => started.length === before + 5);
    expect(started.slice(before).map((one) => one.setup.model)).toEqual(['claude-opus-5-5', 'claude-opus-5-5', 'claude-opus-5-5', 'gpt-6.3-astra', 'gpt-6.3-astra']);
    remote.stop();
    for (const child of [first, second, third]) child.close();
    await until(() => service.live() === 0);
  });

  test("a Codex chat's setup names the runtime, its model and its effort, and the process is started with them", async () => {
    const remote = spawner();
    const before = started.length;
    const child = remote.spawn({ runtime: { ...CODEX, effort: 'high' } });
    await until(() => started.length === before + 1);
    expect(started.at(-1)?.setup.runtime).toEqual({ ...CODEX, effort: 'high' });
    child.close();
    await until(() => service.live() === 0);
  });

  test('a wrong key is refused by the runner and the reply ends as one that could not start', async () => {
    const remote = spawner({ key: () => 'mrk_wrong' });
    const made = fresh({ runner: { spawn: () => remote.spawn(), takes: () => CODEX } });
    made.turns.start(input(1, 'run0000001'));
    const turn = made.turns.find('msg00000001');
    await until(() => turn?.done === true);
    expect(turn?.view(0)).toMatchObject({ state: 'error', error: 'The agent could not start this reply.' });
  });

  test('with no runner url or no runner key the runner is not set up and a spawn is refused', () => {
    for (const remote of [spawner({ urlFile: join(DIR, 'missing') }), spawner({ key: () => null })]) {
      expect(remote.configured()).toBe(false);
      expect(() => remote.spawn()).toThrow('This agent has no runner yet');
    }
    expect(spawner().configured()).toBe(true);
  });

  test('the runner url is a plain http address with a port, and nothing else', () => {
    expect(runnerUrlOf('http://10.200.0.2:8421\n')).toBe('ws://10.200.0.2:8421/chat');
    for (const bad of ['https://10.200.0.2:8421', 'http://10.200.0.2', 'http://10.200.0.2:8421/x', 'http://u:p@10.200.0.2:8421', 'http://10.200.0.2:8421?a=1', 'not a url', '']) expect(runnerUrlOf(bad)).toBeNull();
  });
});

describe('transcript lines from the runner', () => {
  test('a chunk is appended only at the size the copy has, and a mismatch answers that size', async () => {
    const path = join(DIR, 'append', 'one.jsonl');
    expect(await appendHomeAt(path, 0, Buffer.from('ab'), null)).toBeNull();
    expect(await appendHomeAt(path, 0, Buffer.from('xx'), null)).toBe(2);
    expect(await appendHomeAt(path, 2, Buffer.from('cd'), null)).toBeNull();
    expect(readFileSync(path, 'utf8')).toBe('abcd');
  });

  test('the sink answers where to send from again when a write fails, and keeps writing after it', async () => {
    let fail = true;
    const wrote: string[] = [];
    const sinkOf = new TranscriptSink(() => '/agent/project', (path, offset) => {
      if (fail) return Promise.reject(new Error('disk full'));
      wrote.push(`${path}@${String(offset)}`);
      return Promise.resolve(null);
    });
    expect(await sinkOf.write({ path: `${SESSION}.jsonl`, offset: 7, data: 'YQ==' })).toBe(7);
    fail = false;
    expect(await sinkOf.write({ path: `${SESSION}.jsonl`, offset: 7, data: 'YQ==' })).toBeNull();
    expect(wrote).toEqual([`/agent/project/${SESSION}.jsonl@7`]);
  });
});
