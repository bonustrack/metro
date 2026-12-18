import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleClaudeRequest } from '../src/claude/api.js';
import type { RunnerActivity } from '@metro-labs/core/runner-activity';
import { autostartEnabled, ensureSession, prepareRunnerStore, runnerAlive, sessionBlocked, sessionLive, setAutostart, startSession, stopSession, UPDATE_WAIT_MS, type SessionDeps } from '../src/claude/session.js';
import { readAgentActivity } from '../src/claude/runner-activity.js';
import { agentBusy } from '../src/claude/runner-process.js';
import { auth } from './identity-helper.ts';
import { emptySetup } from '@metro-labs/inference/model-config';
import { makeConnection, setupOf } from '../../../packages/inference/test/model-fixture.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
const KEY = `mk_${'a'.repeat(43)}`;
const READY = setupOf('openrouter', [makeConnection('openrouter', { apiKey: 'k', model: 'anthropic/claude' })]);

let dir = '';
let tmux = '';
let calls = '';
let running = '';
let priorConfigDir: string | undefined;
let priorClaudeDir: string | undefined;

function fakeTmux(): void {
  writeFileSync(
    tmux,
    [
      '#!/bin/sh',
      `echo "$*" >> ${calls}`,
      `case "$1" in`,
      `  -V) echo "tmux 3.4"; exit 0;;`,
      `  has-session) test -f ${running}; exit $?;;`,
      `  new-session) touch ${running}; exit 0;;`,
      `  kill-session) rm -f ${running}; exit 0;;`,
      'esac',
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(tmux, 0o755);
}

function agent(): void {
  mkdirSync(join(dir, 'agents'), { recursive: true });
  writeFileSync(join(dir, 'agents', 'agent.json'), JSON.stringify({ version: 1, id: 'agent000001', key: KEY, stations: [] }));
}

const deps = (over: Partial<SessionDeps> = {}): SessionDeps => ({
  tmux,
  metro: ['true'],
  home: join(dir, 'home'),
  agents: join(dir, 'agents'),
  model: () => READY,
  fingerprint: () => null,
  ...over,
});

function activity(pid: number, fields: Record<string, unknown> = {}): void {
  const stat = process.platform === 'linux' && existsSync(`/proc/${String(pid)}/stat`) ? readFileSync(`/proc/${String(pid)}/stat`, 'utf8') : '';
  const procStart = stat === '' ? undefined : stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  mkdirSync(join(dir, 'home', '.metro'), { recursive: true });
  writeFileSync(join(dir, 'home', '.metro', 'agent-status.json'), JSON.stringify({ runner: 'sdk', pid, procStart, updatedAt: Date.now(), phase: 'working', ...fields }));
}

const IDLE = { phase: 'idle', mainPhase: 'idle', workers: 0, pending: 0, approvals: 0 };
const DEAD_PID = 2 ** 22 + 7;

const recorded = (): string[] => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-claude-session-'));
  tmux = join(dir, 'tmux');
  calls = join(dir, 'calls.log');
  running = join(dir, 'running');
  mkdirSync(join(dir, 'home'));
  mkdirSync(join(dir, 'agents'));
  mkdirSync(join(dir, 'config'));
  priorConfigDir = process.env.CLAUDE_CONFIG_DIR;
  priorClaudeDir = process.env.METRO_CLAUDE_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'config');
  process.env.METRO_CLAUDE_DIR = join(dir, 'config');
  fakeTmux();
});

afterEach(() => {
  mock.restore();
  if (priorConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = priorConfigDir;
  if (priorClaudeDir === undefined) delete process.env.METRO_CLAUDE_DIR;
  else process.env.METRO_CLAUDE_DIR = priorClaudeDir;
  rmSync(dir, { recursive: true, force: true });
});

describe('what stands in the way of a session', () => {
  test('no agent, then no model, each named; an agent the organization routes to a ready model is clear', async () => {
    expect(await sessionBlocked(deps())).toBe('no agent on this machine yet');
    agent();
    expect(await sessionBlocked(deps({ model: () => emptySetup() }))).toContain('routes this agent to no model');
    expect(await sessionBlocked(deps())).toBeNull();
  });

  test('a runner store the boot could not prepare holds nothing back: Start and the watcher run metro agent, which prepares it', async () => {
    agent();
    const unprepared = deps({ metro: undefined });
    expect(await sessionBlocked(unprepared)).toBeNull();
    expect((await startSession(unprepared)).running).toBe(true);
    expect(recorded().find((c) => c.startsWith('new-session'))).toEndWith(' agent');
  });

  test('the box needs no credential, since gateway.metro.box routes: only a model id, a region, and an account that is not signed out', async () => {
    agent();
    const keyless = setupOf('openrouter', [makeConnection('openrouter', { model: 'anthropic/claude' })]);
    expect(await sessionBlocked(deps({ model: () => keyless }))).toBeNull();
    expect(await sessionBlocked(deps({ model: () => setupOf('anthropic', [makeConnection('anthropic')]) }))).toBeNull();
    const signedOut = setupOf('openrouter', [makeConnection('openrouter', { model: 'anthropic/claude', signedOut: true })]);
    expect(await sessionBlocked(deps({ model: () => signedOut }))).toContain('OpenRouter has no API key');
    const noModel = setupOf('openrouter', [makeConnection('openrouter')]);
    expect(await sessionBlocked(deps({ model: () => noModel }))).toContain('OpenRouter needs a model id');
    expect(await sessionBlocked(deps({ model: () => setupOf('bedrock', [makeConnection('bedrock', { region: '' })]) }))).toContain('Bedrock needs a region');
  });
});

describe('starting the session', () => {
  test('opens tmux in the home folder with metro agent, whatever runner an older setup or session file names', async () => {
    agent();
    writeFileSync(join(dir, 'agents', 'claude-setup.json'), JSON.stringify({ runner: 'cli' }));
    writeFileSync(join(dir, 'agents', 'claude-session.json'), JSON.stringify({ runner: 'cli', cliSessionId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }));
    const status = await startSession(deps({ metro: ['metro', 'agent'] }));
    expect(status.running).toBe(true);
    expect(status).not.toHaveProperty('runner');
    expect(status).not.toHaveProperty('channels');
    expect(recorded().find((c) => c.startsWith('new-session'))).toBe(`new-session -d -s metro -c ${join(dir, 'home')} -x 200 -y 50 metro agent`);
    expect(recorded().some((c) => c.startsWith('capture-pane') || c.startsWith('send-keys'))).toBe(false);
    expect(existsSync(join(dir, 'config', '.claude.json'))).toBe(false);
  });

  test('a session an older metro started is restarted once after an update, then left alone', async () => {
    agent();
    expect(await ensureSession(deps({ version: '0.1.0-beta.105' }))).toBe('started');
    expect(await ensureSession(deps({ version: '0.1.0-beta.105' }))).toBe('running');
    expect(await ensureSession(deps({ version: '0.1.0-beta.107' }))).toBe('restarted');
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(1);
    expect(recorded().filter((c) => c.startsWith('new-session'))).toHaveLength(2);
    expect(await ensureSession(deps({ version: '0.1.0-beta.107' }))).toBe('running');
    setAutostart(false, join(dir, 'agents'));
    setAutostart(true, join(dir, 'agents'));
    expect(await ensureSession(deps({ version: '0.1.0-beta.107' }))).toBe('running');
  });

  test('a running session is restarted when the cut asks for it, and the cut learns the idle session only from a live idle runner', async () => {
    agent();
    const asked: (string | null)[] = [];
    let want = false;
    const cut = { wanted: (idle: string | null) => { asked.push(idle); return want; } };
    const t = Date.now() - 60 * UPDATE_WAIT_MS;
    expect((await startSession(deps({ cut, now: () => t }))).running).toBe(true);
    expect(await ensureSession(deps({ cut, now: () => t + 120_000 }))).toBe('running');
    activity(DEAD_PID, { ...IDLE, sessionId: 'b1f0c2d4-1111-4222-8333-444455556666' });
    want = true;
    expect(await ensureSession(deps({ cut, now: () => t + 240_000 }))).toBe('restarted');
    expect(asked).toEqual([null, null]);
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(1);
    expect(recorded().filter((c) => c.startsWith('new-session'))).toHaveLength(2);
    activity(process.pid, { ...IDLE, sessionId: 'b1f0c2d4-1111-4222-8333-444455556666' });
    want = false;
    expect(await ensureSession(deps({ cut, now: () => t + 360_000 }))).toBe('running');
    activity(process.pid, { ...IDLE, workers: 1, sessionId: 'b1f0c2d4-1111-4222-8333-444455556666' });
    expect(await ensureSession(deps({ cut, now: () => t + 480_000 }))).toBe('running');
    expect(asked.slice(2)).toEqual(['b1f0c2d4-1111-4222-8333-444455556666', null]);
  });

  test('an update waits while a worker runs, then restarts the session once the runner is done', async () => {
    agent();
    const t = Date.now() - 50 * UPDATE_WAIT_MS;
    expect(await ensureSession(deps({ version: '0.1.0-beta.205', now: () => t }))).toBe('started');
    activity(process.pid, { ...IDLE, phase: 'working', workers: 1 });
    expect(await ensureSession(deps({ version: '0.1.0-beta.206', now: () => t + 120_000 }))).toBe('waiting');
    expect(await ensureSession(deps({ version: '0.1.0-beta.206', now: () => t + 240_000 }))).toBe('waiting');
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(0);
    activity(DEAD_PID, { ...IDLE, phase: 'stopped' });
    expect(await ensureSession(deps({ version: '0.1.0-beta.206', now: () => t + 360_000 }))).toBe('restarted');
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(1);
  });

  test('a worker, a turn, a compaction, a queued message, an approval or a live call keeps a live runner busy; an idle one is not', () => {
    const live = (fields: Record<string, unknown>): RunnerActivity | null => {
      activity(process.pid, { ...IDLE, ...fields });
      return readAgentActivity(join(dir, 'home'));
    };
    for (const busy of [{ workers: 1 }, { mainPhase: 'working' }, { mainPhase: 'compacting' }, { mainPhase: 'approval' }, { pending: 2 }, { approvals: 1 }, { callState: 'speaking' }])
      expect(agentBusy(live(busy))).toBe(true);
    expect(agentBusy(live({}))).toBe(false);
    expect(agentBusy(live({ callState: 'ended' }))).toBe(false);
    activity(DEAD_PID, { ...IDLE, workers: 3 });
    expect(agentBusy(readAgentActivity(join(dir, 'home')))).toBe(false);
    expect(agentBusy(null)).toBe(false);
  });

  test('an update waits six hours at most, and a dead runner never holds it', async () => {
    agent();
    const t = Date.now() - 40 * UPDATE_WAIT_MS;
    expect(await ensureSession(deps({ version: '0.1.0-beta.225', now: () => t }))).toBe('started');
    activity(process.pid, { ...IDLE, workers: 3 });
    expect(await ensureSession(deps({ version: '0.1.0-beta.226', now: () => t + 120_000 }))).toBe('waiting');
    expect(await ensureSession(deps({ version: '0.1.0-beta.226', now: () => t + 120_000 + UPDATE_WAIT_MS - 1 }))).toBe('waiting');
    activity(DEAD_PID, { ...IDLE, workers: 3 });
    expect(await ensureSession(deps({ version: '0.1.0-beta.227', now: () => t + 2 * UPDATE_WAIT_MS }))).toBe('restarted');
  });

  test('an update that changes nothing the session loaded leaves it running and moves it to the new version', async () => {
    agent();
    const t = Date.now() - 30 * UPDATE_WAIT_MS;
    const same = (): string => 'a'.repeat(64);
    expect(await ensureSession(deps({ version: '0.1.0-beta.301', now: () => t, fingerprint: same }))).toBe('started');
    expect(await ensureSession(deps({ version: '0.1.0-beta.302', now: () => t + 120_000, fingerprint: same }))).toBe('running');
    expect(await ensureSession(deps({ version: '0.1.0-beta.302', now: () => t + 240_000, fingerprint: same }))).toBe('running');
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'agents', 'claude-session.json'), 'utf8'))).toMatchObject({ version: '0.1.0-beta.302', fingerprint: same() });
  });

  test('an update that changes what the session loaded waits while the agent works, then restarts it once', async () => {
    agent();
    const t = Date.now() - 20 * UPDATE_WAIT_MS;
    let reads = 0;
    const changed = (): string => {
      reads += 1;
      return 'new';
    };
    expect(await ensureSession(deps({ version: '0.1.0-beta.311', now: () => t, fingerprint: () => 'old' }))).toBe('started');
    activity(process.pid, { ...IDLE, phase: 'working', workers: 1 });
    expect(await ensureSession(deps({ version: '0.1.0-beta.312', now: () => t + 120_000, fingerprint: changed }))).toBe('waiting');
    expect(await ensureSession(deps({ version: '0.1.0-beta.312', now: () => t + 240_000, fingerprint: changed }))).toBe('waiting');
    expect(reads).toBe(1);
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(0);
    activity(DEAD_PID, { ...IDLE, phase: 'stopped' });
    expect(await ensureSession(deps({ version: '0.1.0-beta.312', now: () => t + 360_000, fingerprint: changed }))).toBe('restarted');
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, 'agents', 'claude-session.json'), 'utf8'))).toMatchObject({ version: '0.1.0-beta.312', fingerprint: 'new' });
  });

  test('an unknown fingerprint, from an older metro or one that could not be read, restarts after an update as before', async () => {
    agent();
    const t = Date.now() - 10 * UPDATE_WAIT_MS;
    expect(await ensureSession(deps({ version: '0.1.0-beta.321', now: () => t, fingerprint: () => null }))).toBe('started');
    expect(await ensureSession(deps({ version: '0.1.0-beta.322', now: () => t + 120_000, fingerprint: () => 'kept' }))).toBe('restarted');
    expect(await ensureSession(deps({ version: '0.1.0-beta.323', now: () => t + 240_000, fingerprint: () => null }))).toBe('restarted');
    writeFileSync(join(dir, 'agents', 'claude-session.json'), JSON.stringify({ version: '0.1.0-beta.323' }));
    expect(await ensureSession(deps({ version: '0.1.0-beta.324', now: () => t + 360_000, fingerprint: () => 'kept' }))).toBe('restarted');
    expect(recorded().filter((c) => c.startsWith('kill-session'))).toHaveLength(3);
  });

  test('a box on a Claude login starts with no operator switch, and a model change never stops a running session', async () => {
    agent();
    const agents = join(dir, 'agents');
    writeFileSync(join(agents, 'claude-setup.json'), JSON.stringify({ runner: 'sdk', sdkOnLogin: false }));
    expect(await sessionBlocked(deps())).toBeNull();
    await startSession(deps({ metro: ['metro', 'agent'] }));
    expect(await ensureSession(deps({ model: () => setupOf('codex', [makeConnection('codex', { model: 'gpt-6' })]) }))).toBe('running');
    expect(recorded().some((c) => c.startsWith('kill-session'))).toBe(false);
  });

  test('ensure starts once, then reports running, and honours the auto-start switch', async () => {
    agent();
    expect(await ensureSession(deps())).toBe('started');
    expect(await ensureSession(deps())).toBe('running');
    expect((await stopSession(deps())).running).toBe(false);
    setAutostart(false, join(dir, 'agents'));
    expect(autostartEnabled(join(dir, 'agents'))).toBe(false);
    expect(await ensureSession(deps())).toBe('off');
    setAutostart(true, join(dir, 'agents'));
    expect(await ensureSession(deps({ model: () => emptySetup() }))).toBe('blocked');
  });
});

describe('a tmux that never answers', () => {
  const hanging = (answers: string): void => {
    writeFileSync(tmux, ['#!/bin/sh', `echo "$*" >> ${calls}`, 'case "$1" in', answers, 'esac', 'exec sleep 30', ''].join('\n'));
    chmodSync(tmux, 0o755);
  };

  test('ends each call after its time, and the daemon keeps running meanwhile', async () => {
    agent();
    hanging('');
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 5);
    try {
      const started = Date.now();
      expect(await ensureSession(deps({ tmuxWaitMs: 200 }))).toBe('blocked');
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(ticks).toBeGreaterThan(20);
    } finally {
      clearInterval(timer);
    }
  });

  test('a start that hangs is recorded as failed instead of holding the daemon', async () => {
    agent();
    hanging('  -V) exit 0;;\n  has-session|list-sessions) exit 1;;');
    const status = await startSession(deps({ tmuxWaitMs: 200 }));
    expect(status.running).toBe(false);
    expect(status.lastError).toContain('did not finish in time');
    expect(recorded().filter((c) => c.startsWith('new-session'))).toHaveLength(1);
  });
});

describe('whether the runner is up', () => {
  test('only a live runner process counts, not the tmux session that is still preparing its store', async () => {
    agent();
    await startSession(deps());
    expect(await sessionLive(deps())).toBe(true);
    expect(runnerAlive(deps())).toBe(false);
    activity(process.pid);
    expect(runnerAlive(deps())).toBe(true);
    activity(2 ** 22 + 7);
    expect(runnerAlive(deps())).toBe(false);
  });
});

describe('preparing the runner store', () => {
  test('runs metro agent --prepare and names what went wrong when it fails', async () => {
    const prior = process.env.METRO_CLI_BIN;
    const cli = join(dir, 'cli.mjs');
    const seen = join(dir, 'args.json');
    writeFileSync(cli, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)));\nif (process.env.FAIL_PREPARE === '1') { process.stderr.write('no network'); process.exit(3); }\n`);
    process.env.METRO_CLI_BIN = cli;
    try {
      await prepareRunnerStore();
      expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual(['agent', '--prepare']);
      process.env.FAIL_PREPARE = '1';
      await expect(prepareRunnerStore()).rejects.toThrow('metro agent --prepare failed: no network');
    } finally {
      delete process.env.FAIL_PREPARE;
      if (prior === undefined) delete process.env.METRO_CLI_BIN;
      else process.env.METRO_CLI_BIN = prior;
    }
  });
});

describe('the session over the API', () => {
  let server: Server;
  let base = '';

  beforeEach(async () => {
    server = createServer((req, res) => {
      const ok = handleClaudeRequest(req, res, {
        session: deps(),
      });
      if (!ok) res.writeHead(404).end();
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterEach(() => {
    server.close();
  });

  const call = async (method: string, body?: unknown, who = OWNER): Promise<Response> =>
    fetch(`${base}/api/claude/session`, {
      method,
      headers: { authorization: await auth(who), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  test('the owner reads the status, starts, stops and flips auto-start; a start with nothing ready is a 409', async () => {
    const blocked = (await (await call('GET')).json()) as { running: boolean; blocked: string | null; autostart: boolean };
    expect(blocked).toMatchObject({ running: false, blocked: 'no agent on this machine yet', autostart: true });
    expect((await call('POST', { action: 'start' })).status).toBe(409);
    agent();
    const started = (await (await call('POST', { action: 'start' })).json()) as { running: boolean };
    expect(started.running).toBe(true);
    const stopped = (await (await call('POST', { action: 'stop' })).json()) as { running: boolean; autostart: boolean };
    expect(stopped).toMatchObject({ running: false, autostart: false });
    expect(await ensureSession(deps())).toBe('off');
    expect(await (await call('POST', { action: 'start' })).json()).toMatchObject({ running: true, autostart: true });
    expect((await call('POST', { action: 'sideways' })).status).toBe(400);
  });
});
