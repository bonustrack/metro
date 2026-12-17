import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { memoryLauncher, memoryRoutineAnswer, routineAnswer, runLauncher } from '../src/memory-routine-tool.ts';

let home = '';

const textOf = (answer: { content: unknown[] }): string => (answer.content[0] as { text: string }).text;

function launcher(script: string): string {
  const path = memoryLauncher(home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'metro-memory-tool-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.METRO_AGENT_KEY;
});

describe('memory_routine', () => {
  test('says so when the server has no launcher, and runs nothing', async () => {
    let ran = false;
    const answer = await memoryRoutineAnswer(home, () => {
      ran = true;
      return Promise.resolve({ code: 0, output: '', errors: '' });
    });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toBe('The memory routine is not set up on this server yet, so nothing ran.');
    expect(ran).toBe(false);
  });

  test('runs the launcher in the home with a bare environment and answers what it printed', async () => {
    process.env.METRO_AGENT_KEY = 'mk_secret';
    launcher('echo "home=$HOME path=$PATH key=${METRO_AGENT_KEY:-none} cwd=$(pwd -P)"; echo "noise" >&2');
    const answer = await memoryRoutineAnswer(home);
    expect(answer.isError).toBeUndefined();
    expect(textOf(answer)).toBe(`home=${home} path=/usr/bin:/bin key=none cwd=${realpathSync(home)}`);
  });

  test('a failed run answers an error with the exit code, what it printed and why', async () => {
    launcher('echo "skipped half"; echo "the runner is missing" >&2; exit 3');
    const answer = await memoryRoutineAnswer(home);
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toBe('The memory routine failed (exit 3).\nskipped half\nthe runner is missing');
  });

  test('a run that does not end is stopped', async () => {
    const run = await runLauncher(launcher('exec sleep 30'), home, 200);
    expect(run.code).toBeNull();
    expect(textOf(routineAnswer(run))).toBe('The memory routine could not start or did not end in time.');
  });

  test('a launcher that cannot start is an error, not a crash', async () => {
    const path = launcher('echo never');
    chmodSync(path, 0o644);
    const answer = await memoryRoutineAnswer(home);
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toContain('could not start or did not end in time');
  });

  test('a quiet run says so, and a long report keeps its end', () => {
    expect(textOf(routineAnswer({ code: 0, output: ' \n', errors: 'ignored' }))).toBe('The memory routine ended and reported nothing.');
    const long = routineAnswer({ code: 0, output: `${'a'.repeat(9_000)}the end`, errors: '' });
    expect(textOf(long)).toHaveLength(4_000);
    expect(textOf(long).endsWith('the end')).toBe(true);
  });
});
