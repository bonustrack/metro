import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { handleClaudeRequest } from '../src/claude/api.ts';
import { auth } from './identity-helper.ts';
import { join } from 'node:path';
import { CHAT_HELD, spawnChatTurn } from '../src/claude/chat-process.ts';
import { sessionBlocked, type SessionDeps } from '../src/claude/session.ts';
import { MEMORY_MOVING, sessionHold } from '../src/claude/session-hold.ts';
import { forgetOwedStart, resetSwitchWait, switchStep, type SessionSwitch } from '../src/claude/session-switch.ts';
import { setAutostart } from '../src/claude/session.ts';
import { makeConnection, setupOf } from '../../../packages/inference/test/model-fixture.ts';

const READY = setupOf('openrouter', [makeConnection('openrouter', { apiKey: 'k', model: 'anthropic/claude' })]);

let dir = '';
let running = '';

function fakeTmux(): string {
  const tmux = join(dir, 'tmux');
  writeFileSync(tmux, ['#!/bin/sh', 'case "$1" in', '  -V) echo "tmux 3.4"; exit 0;;', `  has-session) test -f ${running}; exit $?;;`, `  new-session) touch ${running}; exit 0;;`, `  kill-session) rm -f ${running}; exit 0;;`, 'esac', 'exit 1', ''].join('\n'));
  chmodSync(tmux, 0o755);
  return tmux;
}

let tmux = '';
const deps = (): SessionDeps => ({ tmux, metro: ['true'], home: join(dir, 'home'), agents: join(dir, 'agents'), model: () => READY });

interface Seen {
  wanted: boolean;
  claimed: boolean;
  calls: string[];
  heldDuringRun: string | null;
  liveDuringRun: boolean;
}

function fakeSwitch(seen: Seen): SessionSwitch {
  return {
    wanted: () => seen.wanted,
    claim: () => {
      seen.calls.push('claim');
      return Promise.resolve(seen.claimed);
    },
    run: () => {
      seen.calls.push('run');
      seen.heldDuringRun = sessionBlocked(deps());
      seen.liveDuringRun = existsSync(running);
      return Promise.resolve();
    },
    release: () => {
      seen.calls.push('release');
      return Promise.resolve();
    },
  };
}

const fresh = (): Seen => ({ wanted: true, claimed: true, calls: [], heldDuringRun: null, liveDuringRun: true });

function busy(): void {
  mkdirSync(join(dir, 'home', '.metro'), { recursive: true });
  writeFileSync(join(dir, 'home', '.metro', 'agent-status.json'), JSON.stringify({ runner: 'sdk', pid: process.pid, updatedAt: Date.now(), phase: 'working', mainPhase: 'working', workers: 1, pending: 0, approvals: 0 }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-session-switch-'));
  running = join(dir, 'running');
  mkdirSync(join(dir, 'home'));
  mkdirSync(join(dir, 'agents'));
  writeFileSync(join(dir, 'agents', 'agent.json'), JSON.stringify({ version: 1, id: 'agent000001', key: `mk_${'a'.repeat(43)}`, stations: [] }));
  tmux = fakeTmux();
  resetSwitchWait();
  forgetOwedStart();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the memory switch around the session', () => {
  test('runs while the session is stopped, holds the session and chats meanwhile, and lets go after', async () => {
    const seen = fresh();
    await switchStep(deps(), fakeSwitch(seen));
    expect(seen.calls).toEqual(['claim', 'run', 'release']);
    expect(seen.heldDuringRun).toBe(MEMORY_MOVING);
    expect(seen.liveDuringRun).toBe(false);
    expect(sessionHold()).toBeNull();
    expect(sessionBlocked(deps())).toBeNull();
  });

  test('stops a session that is idle, moves, and starts it again, also when it does not start by itself', async () => {
    for (const autostart of [true, false]) {
      setAutostart(autostart, join(dir, 'agents'));
      writeFileSync(running, '');
      const seen = fresh();
      await switchStep(deps(), fakeSwitch(seen), { pollMs: 10 });
      expect(seen.calls).toEqual(['claim', 'run', 'release']);
      expect(seen.liveDuringRun).toBe(false);
      expect(existsSync(running)).toBe(true);
    }
  });

  test('a session the move stopped is started again when the move fails too', async () => {
    setAutostart(false, join(dir, 'agents'));
    writeFileSync(running, '');
    const failing: SessionSwitch = { wanted: () => true, claim: () => Promise.resolve(true), run: () => Promise.reject(new Error('api down')), release: () => Promise.resolve() };
    await switchStep(deps(), failing, { pollMs: 10 });
    expect(existsSync(running)).toBe(true);
  });

  test('a stop that outlasts the wait is still owed a start, but the owner\'s own Stop, or ten minutes, ends that', async () => {
    setAutostart(false, join(dir, 'agents'));
    writeFileSync(tmux, ['#!/bin/sh', 'case "$1" in', '  -V) echo "tmux 3.4"; exit 0;;', `  has-session) test -f ${running}; exit $?;;`, `  new-session) touch ${running}; exit 0;;`, 'esac', 'exit 0', ''].join('\n'));
    const t = Date.now();
    const slow = (): Promise<void> => switchStep(deps(), fakeSwitch(fresh()), { pollMs: 10, stopWaitMs: 30, now: () => t });
    writeFileSync(running, '');
    await slow();
    rmSync(running);
    await switchStep(deps(), null, { now: () => t + 60_000 });
    expect(existsSync(running)).toBe(true);
    await slow();
    const server = createServer((req, res) => {
      if (!handleClaudeRequest(req, res, { session: deps() })) res.writeHead(404).end();
    });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const at = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/api/claude/session`;
    const stop = await fetch(at, { method: 'POST', headers: { authorization: await auth(OWNER), 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop' }) });
    server.close();
    expect(stop.status).toBe(200);
    rmSync(running, { force: true });
    await switchStep(deps(), null, { now: () => t + 60_000 });
    expect(existsSync(running)).toBe(false);
    writeFileSync(running, '');
    await slow();
    rmSync(running);
    await switchStep(deps(), null, { now: () => t + 11 * 60_000 });
    expect(existsSync(running)).toBe(false);
  });

  test('a session that was already stopped stays stopped when it does not start by itself', async () => {
    setAutostart(false, join(dir, 'agents'));
    await switchStep(deps(), fakeSwitch(fresh()));
    expect(existsSync(running)).toBe(false);
  });

  test('waits while the agent works, as long as an update restart would', async () => {
    writeFileSync(running, '');
    busy();
    const seen = fresh();
    const start = Date.now();
    await switchStep(deps(), fakeSwitch(seen), { now: () => start });
    await switchStep(deps(), fakeSwitch(seen), { now: () => start + 60_000 });
    expect(seen.calls).toEqual([]);
    expect(existsSync(running)).toBe(true);
  });

  test('does nothing when the move is not wanted, or the routine or a chat holds it back', async () => {
    const quiet = { ...fresh(), wanted: false };
    await switchStep(deps(), fakeSwitch(quiet));
    expect(quiet.calls).toEqual([]);
    const blocked = { ...fresh(), claimed: false };
    writeFileSync(running, '');
    await switchStep(deps(), fakeSwitch(blocked), { pollMs: 10 });
    expect(blocked.calls).toEqual(['claim']);
    expect(existsSync(running)).toBe(true);
    await switchStep(deps(), null);
  });

  test('sessions are held while the move claims its lock, and let go when the claim fails', async () => {
    const heldDuringClaim: (string | null)[] = [];
    const claiming = (claimed: boolean): SessionSwitch => ({
      wanted: () => true,
      claim: () => {
        heldDuringClaim.push(sessionHold());
        return Promise.resolve(claimed);
      },
      run: () => Promise.resolve(),
      release: () => Promise.resolve(),
    });
    await switchStep(deps(), claiming(false));
    expect(sessionHold()).toBeNull();
    await switchStep(deps(), claiming(true));
    expect(heldDuringClaim).toEqual([MEMORY_MOVING, MEMORY_MOVING]);
    expect(sessionHold()).toBeNull();
  });

  test('a chat turn is refused with a plain sentence while the memory moves', async () => {
    let refusal: unknown = null;
    const sw: SessionSwitch = {
      wanted: () => true,
      claim: () => Promise.resolve(true),
      run: () => {
        try {
          spawnChatTurn(() => false);
        } catch (err) {
          refusal = err;
        }
        return Promise.resolve();
      },
      release: () => Promise.resolve(),
    };
    await switchStep(deps(), sw);
    expect(refusal).toMatchObject({ status: 503, message: CHAT_HELD });
  });
});
