import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { jobCommand, shellCommand, timedShell, timeoutArgs, type ComputerHost } from '../src/computer/host.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import { freshHome, localHost, textOf } from './computer-host.ts';

const home = freshHome();
const TIMEOUT = '/usr/bin/timeout';
const timed: ComputerHost = { ...localHost(home), shell: timedShell((command, place, timeoutMs) => [TIMEOUT, timeoutArgs(command, place, timeoutMs)]) };
const bash = (command: string, more: Record<string, unknown> = {}) => runComputerTool('bash', { command, ...more }, new ComputerSession(), timed);
const hasSetsid = spawnSync('/bin/sh', ['-c', 'command -v setsid']).status === 0;
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function eventually(check: () => boolean, ms: number): Promise<boolean> {
  for (const started = Date.now(); Date.now() - started < ms; await Bun.sleep(50)) if (check()) return true;
  return check();
}

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe.if(existsSync(TIMEOUT))('nothing the agent can run today is lost', () => {
  test('a process detached with nohup keeps running after its bash call returns', async () => {
    const marker = join(home, 'nohup-done');
    const started = Date.now();
    expect(textOf(await bash(`nohup sh -c 'sleep 1; touch ${marker}' >/dev/null 2>&1 & echo detached`))).toBe('detached\n');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(existsSync(marker)).toBe(false);
    expect(await eventually(() => existsSync(marker), 3000)).toBe(true);
  });

  test.if(hasSetsid)('a process detached with setsid keeps running after its bash call returns', async () => {
    const marker = join(home, 'setsid-done');
    expect(textOf(await bash(`setsid sh -c 'sleep 1; touch ${marker}' >/dev/null 2>&1 < /dev/null & echo detached`))).toBe('detached\n');
    expect(existsSync(marker)).toBe(false);
    expect(await eventually(() => existsSync(marker), 3000)).toBe(true);
  });

  test('a command past its time limit takes what it started in the background with it', async () => {
    const pidFile = join(home, 'child.pid');
    const result = await bash(`sleep 30 & echo $! > ${pidFile}; sleep 30`, { timeout_ms: 1000 });
    expect(textOf(result)).toStartWith('Timed out after 1 s');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(await eventually(() => !alive(pid), 3000)).toBe(true);
  });
});

describe("bash runs with the agent's own environment", () => {
  const agent = { name: 'agent', uid: 1001, gid: 1001, home: '/home/agent' };
  const own = 'PATH=/home/agent/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

  test("bash and background jobs get the agent's own PATH, with ~/.local/bin first", () => {
    for (const [, args] of [shellCommand(agent, 'ls', { dir: '/home/agent', mark: 'M:' }, 1000), jobCommand(agent, 'ls', '/home/agent')]) {
      expect(args).toContain(own);
      expect(args).toContain('HOME=/home/agent');
      expect(args).not.toContain('PATH=/usr/bin:/bin');
    }
  });
});
