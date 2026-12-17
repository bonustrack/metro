import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Runner } from '../src/agent-user/schedules.ts';
import type { AgentUser } from '../src/agent-user/user.ts';
import { ensureMemoryRun, launcherPath } from '../src/claude/memory-routine.ts';

const CLI = '/var/lib/metro/.npm-global/lib/node_modules/@stage-labs/metro/dist/cli.js';

let home = '';
let user: AgentUser;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'metro-memory-job-'));
  user = { name: 'agent', uid: 1001, gid: 1001, home };
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function cron(initial: string, unreadable = false): Runner & { tab: () => string; writes: () => number } {
  let tab = initial;
  let writes = 0;
  return {
    run: (file, args, input) => {
      const call = [file, ...args].join(' ');
      if (call === 'crontab -l -u agent' && unreadable) return { status: null, stdout: '', stderr: '' };
      if (call === 'crontab -l -u agent') return tab === '' ? { status: 1, stdout: '', stderr: 'no crontab for agent\n' } : { status: 0, stdout: tab };
      if (call === 'crontab -u agent -') {
        tab = input ?? '';
        writes += 1;
        return { status: 0, stdout: '' };
      }
      return { status: 0, stdout: '' };
    },
    tab: () => tab,
    writes: () => writes,
  };
}

const deps = (runner: Runner): Parameters<typeof ensureMemoryRun>[0] => ({ user, runner, cli: CLI, port: '8420' });

const block = (line: string): string => `# metro memory routine: begin\n${line}\n# metro memory routine: end\n`;

describe('the memory run on a box', () => {
  test('has its launcher, which the Memory routine on metro.box starts through the chat session, and no job in the crontab', () => {
    const runner = cron('MAILTO=agent@example.com\n*/5 * * * * /home/agent/check.sh\n');
    expect(ensureMemoryRun(deps(runner))).toBe(false);
    expect(runner.writes()).toBe(0);
    const launcher = readFileSync(launcherPath(user), 'utf8');
    expect(launcherPath(user)).toBe(`${home}/.metro/bin/memory-routine`);
    expect(launcher).toContain(`exec node '${CLI}' memory "$@"`);
    expect(launcher).toContain("METRO_WEBHOOK_PORT='8420'");
    expect(launcher).toContain(`PATH='${home}/.local/bin:`);
    expect(statSync(launcherPath(user)).mode & 0o777).toBe(0o755);
  });

  test("the cron block an older version wrote is removed once, and the agent's other lines stay", () => {
    const old = `0 0,12 * * * ${launcherPath(user)} >> ${home}/.metro/memory-routine.log 2>&1`;
    const runner = cron(`MAILTO=agent@example.com\n*/5 * * * * /home/agent/check.sh\n${block(old)}`);
    expect(ensureMemoryRun(deps(runner))).toBe(true);
    expect(runner.tab()).toBe('MAILTO=agent@example.com\n*/5 * * * * /home/agent/check.sh\n');
    expect(ensureMemoryRun(deps(runner))).toBe(false);
    expect(runner.writes()).toBe(1);
  });

  test('a crontab that held only the block ends empty, and a line left outside a broken block goes too', () => {
    const old = `0 0,12 * * * ${launcherPath(user)} >> ${home}/.metro/memory-routine.log 2>&1`;
    const only = cron(block(old));
    ensureMemoryRun(deps(only));
    expect(only.tab()).toBe('');
    const broken = cron(`# metro memory routine: begin\n${old}\n0 3 * * * /home/agent/backup.sh\n`);
    ensureMemoryRun(deps(broken));
    expect(broken.tab()).toBe('0 3 * * * /home/agent/backup.sh\n');
  });

  test("an own memory job an older version switched off stays a comment: it is not switched back on", () => {
    const own = `# replaced by memory-routine: 30 2 * * * ${home}/scripts/memory-upkeep.sh`;
    const old = `0 0,12 * * * ${launcherPath(user)} >> ${home}/.metro/memory-routine.log 2>&1`;
    const runner = cron(`${own}\n${block(old)}`);
    ensureMemoryRun(deps(runner));
    expect(runner.tab()).toBe(`${own}\n`);
  });

  test('a crontab that cannot be read is never written, and the failure is thrown', () => {
    const runner = cron('*/5 * * * * /home/agent/check.sh\n', true);
    expect(() => ensureMemoryRun(deps(runner))).toThrow('could not read the crontab of agent');
    expect(runner.writes()).toBe(0);
  });

  test('without an agent user or the CLI path nothing is written', () => {
    const runner = cron(block('0 0,12 * * * /somewhere/memory-routine'));
    expect(ensureMemoryRun({ ...deps(runner), user: null })).toBe(false);
    expect(ensureMemoryRun({ ...deps(runner), cli: '' })).toBe(false);
    expect(runner.writes()).toBe(0);
    expect(existsSync(launcherPath(user))).toBe(false);
  });
});
