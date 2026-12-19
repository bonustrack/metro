import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ComputerHost } from '../src/computer/host.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import { freshHome, localHost, textOf } from './computer-host.ts';

const home = freshHome();
const host = localHost(home);
const bash = (session: ComputerSession, command: string, more: Record<string, unknown> = {}, on: ComputerHost = host) =>
  runComputerTool('bash', { command, ...more }, session, on);

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('bash keeps its folder within a session', () => {
  test('cd carries to the next call, variables do not, and another session starts at home', async () => {
    const session = new ComputerSession();
    expect(textOf(await bash(session, 'mkdir -p a/b && cd a/b && X=1'))).toBe('(no output, exit code 0)');
    expect(textOf(await bash(session, 'pwd; echo "${X:-unset}"'))).toBe(`${join(home, 'a', 'b')}\nunset\n`);
    expect(textOf(await bash(new ComputerSession(), 'pwd'))).toBe(`${home}\n`);
  });

  test('a failing command keeps the folder it moved to, and a subshell moves nothing', async () => {
    const session = new ComputerSession();
    expect((await bash(session, 'mkdir -p c && cd c; exit 3')).isError).toBe(true);
    expect(textOf(await bash(session, '(cd /); pwd'))).toBe(`${join(home, 'c')}\n`);
  });

  test('a command past its time limit keeps the folder it started in', async () => {
    const session = new ComputerSession();
    await bash(session, 'mkdir -p d/e && cd d');
    expect((await bash(session, 'cd e; sleep 3', { timeout_ms: 1000 })).isError).toBe(true);
    expect(textOf(await bash(session, 'pwd'))).toBe(`${join(home, 'd')}\n`);
  });

  test('a folder that is gone falls back to home and says so', async () => {
    const session = new ComputerSession();
    mkdirSync(join(home, 'gone'));
    await bash(session, 'cd gone');
    rmSync(join(home, 'gone'), { recursive: true });
    const text = textOf(await bash(session, 'pwd'));
    expect(text).toBe(`[the folder ${join(home, 'gone')} is gone or closed to the agent: this command runs in ${home}]\n${home}\n`);
    expect(textOf(await bash(session, 'pwd'))).toBe(`${home}\n`);
  });

  test('the saved folder is only ever a cd target, never run as a command', async () => {
    const session = new ComputerSession();
    const marker = join(home, 'injected');
    session.moveTo(`/nowhere/$(touch ${marker})`);
    session.moveTo('relative/folder');
    session.moveTo('/two\nlines');
    const text = textOf(await bash(session, 'pwd'));
    expect(text).toContain(`[the folder /nowhere/$(touch ${marker}) is gone`);
    expect(text).toEndWith(`${home}\n`);
    expect(existsSync(marker)).toBe(false);
  });

  test('nothing of the folder report shows in the output, and what the shell said before the command is kept', async () => {
    const session = new ComputerSession();
    expect(textOf(await bash(session, 'echo hi >&2'))).toBe('hi\n');
    const refusing: ComputerHost = {
      ...host,
      shell: (_command, _place, _timeoutMs, _out, err) => {
        err.push(Buffer.from('sudo: a password is required\n'));
        return Promise.resolve({ status: 1, signal: null, timedOut: false, ms: 5 });
      },
    };
    const result = await bash(session, 'ls', {}, refusing);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Exit code 1\nsudo: a password is required\n');
  });
});
