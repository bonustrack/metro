import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scriptCommand, shellCommand, type ComputerHost } from '../src/computer/host.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { NO_AGENT_USER, runComputerTool } from '../src/computer/tools.ts';
import { freshHome, localHost, runsAsRoot, textOf } from './computer-host.ts';

const home = freshHome();
const host = localHost(home);
const run = (name: string, args: Record<string, unknown>, on: ComputerHost | null = host) => runComputerTool(name, args, new ComputerSession(), on);

afterAll(() => {
  chmodSync(home, 0o755);
  for (const locked of ['locked', 'edit-locked']) if (existsSync(join(home, locked))) chmodSync(join(home, locked), 0o755);
  rmSync(home, { recursive: true, force: true });
});

describe('bash on the computer', () => {
  test('runs in the home folder and answers stdout and stderr together', async () => {
    const result = await run('bash', { command: 'pwd; echo out; echo err >&2' });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(`${home}\nout\nerr\n`);
  });

  test('a command that prints nothing still says it worked', async () => {
    expect(textOf(await run('bash', { command: 'true' }))).toBe('(no output, exit code 0)');
  });

  test('a failing command is an error with its exit code and its output', async () => {
    const result = await run('bash', { command: 'echo nope; exit 3' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Exit code 3\nnope\n');
  });

  test('a command past its time limit is stopped and said so, never an empty success', async () => {
    const result = await run('bash', { command: 'echo begun; sleep 3', timeout_ms: 1000 });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toStartWith('Timed out after 1 s');
    expect(textOf(result)).toContain('begun');
  });

  test('long output keeps its start and its end and says how much was cut', async () => {
    const text = textOf(await run('bash', { command: "printf 'START'; head -c 100000 /dev/zero | tr '\\0' a; printf 'END'" }));
    expect(text).toStartWith('START');
    expect(text).toEndWith('END');
    expect(text).toContain('[output cut: 100008 bytes in all, 70008 left out here');
    expect(text.length).toBeLessThan(30_200);
  });

  test('a process left in the background does not hold the answer', async () => {
    const started = Date.now();
    expect(textOf(await run('bash', { command: 'sleep 3 & echo started' }))).toBe('started\n');
    expect(Date.now() - started).toBeLessThan(2500);
  });

  test('bad arguments are refused before anything runs', async () => {
    for (const args of [{}, { command: '  ' }, { command: 'ls', timeout_ms: 5 }, { command: 'ls', timeout_ms: 700_000 }, { command: 'ls', timeout_ms: '9' }]) {
      const result = await run('bash', args);
      expect(result.isError).toBe(true);
    }
  });

  test('a command that cannot start is an error, not an empty answer', async () => {
    const broken: ComputerHost = { ...host, shell: () => Promise.reject(new Error('spawn sudo ENOENT')) };
    const result = await run('bash', { command: 'ls' }, broken);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('could not be started as the agent: spawn sudo ENOENT');
  });
});

describe('read_file on the computer', () => {
  test('numbers the lines, from the home folder or ~/', async () => {
    writeFileSync(join(home, 'notes.txt'), 'one\ntwo\nthree\n');
    expect(textOf(await run('read_file', { path: 'notes.txt' }))).toBe('     1\tone\n     2\ttwo\n     3\tthree');
    expect(textOf(await run('read_file', { path: '~/notes.txt', offset: 2, limit: 1 }))).toBe('     2\ttwo\n[more lines follow: call read_file with offset 3 to read on]');
    expect(textOf(await run('read_file', { path: join(home, 'notes.txt'), offset: 3 }))).toBe('     3\tthree');
  });

  test('an empty file and an offset past the end say so', async () => {
    writeFileSync(join(home, 'empty.txt'), '');
    expect(textOf(await run('read_file', { path: 'empty.txt' }))).toBe(`(${join(home, 'empty.txt')} is empty)`);
    expect(textOf(await run('read_file', { path: 'notes.txt', offset: 9 }))).toContain('has fewer than 9 lines');
  });

  test('a missing file, a folder and a binary file are errors', async () => {
    writeFileSync(join(home, 'bin.dat'), Buffer.from([1, 0, 2]));
    expect(textOf(await run('read_file', { path: 'missing.txt' }))).toContain('no such file');
    expect(textOf(await run('read_file', { path: '.' }))).toContain('is a folder');
    expect(textOf(await run('read_file', { path: 'bin.dat' }))).toContain('binary');
    for (const args of [{}, { path: '' }, { path: 'notes.txt', offset: 0 }, { path: 'notes.txt', limit: 5000 }]) expect((await run('read_file', args)).isError).toBe(true);
  });

  test('a long line is cut, and a large file stops at the byte cap with where to read on', async () => {
    writeFileSync(join(home, 'wide.txt'), `${'w'.repeat(3000)}\n`);
    expect(textOf(await run('read_file', { path: 'wide.txt' }))).toEndWith(`${'w'.repeat(2000)} [line cut]`);
    writeFileSync(join(home, 'big.txt'), `${Array.from({ length: 3000 }, (_, i) => `${String(i + 1)} ${'x'.repeat(100)}`).join('\n')}\n`);
    const lines = textOf(await run('read_file', { path: 'big.txt' })).split('\n');
    const next = Number(/offset (\d+)/.exec(lines.at(-1) ?? '')?.[1]);
    expect(next).toBe(lines.length);
    expect(lines.at(-2)).toStartWith(`${String(next - 1).padStart(6)}\t${String(next - 1)} `);
  });

  test.skipIf(runsAsRoot)('a file the agent may not read is an error', async () => {
    writeFileSync(join(home, 'secret.txt'), 'x');
    chmodSync(join(home, 'secret.txt'), 0o000);
    expect(textOf(await run('read_file', { path: 'secret.txt' }))).toContain('may not read');
  });
});

describe('write_file on the computer', () => {
  test('makes missing folders and answers where it wrote', async () => {
    const result = await run('write_file', { path: 'new/dir/a.txt', content: 'hello\n' });
    expect(textOf(result)).toBe(`Wrote 6 bytes to ${join(home, 'new', 'dir', 'a.txt')}`);
    expect(readFileSync(join(home, 'new', 'dir', 'a.txt'), 'utf8')).toBe('hello\n');
  });

  test('keeps the mode of a file it replaces, and writes through a link', async () => {
    writeFileSync(join(home, 'kept.txt'), 'old');
    chmodSync(join(home, 'kept.txt'), 0o600);
    await run('write_file', { path: 'kept.txt', content: 'new' });
    expect(statSync(join(home, 'kept.txt')).mode & 0o777).toBe(0o600);
    symlinkSync('kept.txt', join(home, 'link.txt'));
    expect(textOf(await run('write_file', { path: 'link.txt', content: 'through' }))).toContain(join(home, 'kept.txt'));
    expect(lstatSync(join(home, 'link.txt')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(home, 'kept.txt'), 'utf8')).toBe('through');
  });

  test('a folder is refused, and so is anything but text', async () => {
    expect(textOf(await run('write_file', { path: 'new', content: 'x' }))).toContain('is a folder');
    expect((await run('write_file', { path: 'x.txt', content: 7 })).isError).toBe(true);
  });

  test.skipIf(runsAsRoot)('a path the agent cannot write is an error and nothing is written', async () => {
    mkdirSync(join(home, 'locked'));
    chmodSync(join(home, 'locked'), 0o555);
    expect(textOf(await run('write_file', { path: 'locked/x.txt', content: 'x' }))).toContain('may not write in the folder');
    expect(existsSync(join(home, 'locked', 'x.txt'))).toBe(false);
    writeFileSync(join(home, 'ro.txt'), 'ro');
    chmodSync(join(home, 'ro.txt'), 0o444);
    expect(textOf(await run('write_file', { path: 'ro.txt', content: 'x' }))).toContain('may not write');
    expect(readFileSync(join(home, 'ro.txt'), 'utf8')).toBe('ro');
  });
});

describe('edit_file on the computer', () => {
  const file = join(home, 'e.txt');

  test('replaces text found exactly once', async () => {
    writeFileSync(file, 'alpha\nbeta\nalpha\n');
    expect(textOf(await run('edit_file', { path: 'e.txt', old_string: 'beta', new_string: 'BETA' }))).toBe(`Edited ${file}: 1 replacement`);
    expect(readFileSync(file, 'utf8')).toBe('alpha\nBETA\nalpha\n');
  });

  test('missing or repeated text fails and changes nothing, unless replace_all', async () => {
    writeFileSync(file, 'alpha\nbeta\nalpha\n');
    const missing = await run('edit_file', { path: 'e.txt', old_string: 'gamma', new_string: 'x' });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('was not found');
    const twice = await run('edit_file', { path: 'e.txt', old_string: 'alpha', new_string: 'x' });
    expect(twice.isError).toBe(true);
    expect(textOf(twice)).toContain('2 times');
    expect(readFileSync(file, 'utf8')).toBe('alpha\nbeta\nalpha\n');
    expect(textOf(await run('edit_file', { path: 'e.txt', old_string: 'alpha', new_string: '$&', replace_all: true }))).toBe(`Edited ${file}: 2 replacements`);
    expect(readFileSync(file, 'utf8')).toBe('$&\nbeta\n$&\n');
  });

  test('refuses what it cannot edit safely', async () => {
    writeFileSync(join(home, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    expect(textOf(await run('edit_file', { path: 'latin.txt', old_string: 'ca', new_string: 'x' }))).toContain('not UTF-8');
    expect(textOf(await run('edit_file', { path: 'nothing.txt', old_string: 'a', new_string: 'b' }))).toContain('no such file');
    for (const args of [{ path: 'e.txt', old_string: '', new_string: 'x' }, { path: 'e.txt', old_string: 'x', new_string: 'x' }, { path: 'e.txt', old_string: 'beta', new_string: 'b', replace_all: 'yes' }])
      expect((await run('edit_file', args)).isError).toBe(true);
  });

  test.skipIf(runsAsRoot)('a file in a folder the agent cannot write is an error and stays as it was', async () => {
    mkdirSync(join(home, 'edit-locked'));
    writeFileSync(join(home, 'edit-locked', 'f.txt'), 'one');
    chmodSync(join(home, 'edit-locked'), 0o555);
    expect((await run('edit_file', { path: 'edit-locked/f.txt', old_string: 'one', new_string: 'two' })).isError).toBe(true);
    expect(readFileSync(join(home, 'edit-locked', 'f.txt'), 'utf8')).toBe('one');
  });
});

describe('without an agent user', () => {
  test('every computer tool is refused and nothing runs as the daemon user', async () => {
    const marker = join(home, 'ran-as-daemon');
    for (const name of ['bash', 'bash_output', 'bash_kill', 'read_file', 'write_file', 'edit_file', 'glob', 'grep']) {
      const result = await runComputerTool(name, { command: `touch ${marker}`, path: marker, content: 'x', old_string: 'a', new_string: 'b', job_id: 'job-1', pattern: '*' }, new ComputerSession());
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(NO_AGENT_USER);
    }
    expect(existsSync(marker)).toBe(false);
    expect(textOf(await run('bash', { command: `touch ${marker}` }, null))).toBe(NO_AGENT_USER);
    expect(textOf(await run('bash', { command: `touch ${marker}`, run_in_background: true }, null))).toBe(NO_AGENT_USER);
    await Bun.sleep(300);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('with an agent user', () => {
  const agent = { name: 'agent', uid: 1001, gid: 1001, home: '/home/agent' };

  test('bash runs through sudo as the agent, under a time limit that stops the whole process group', () => {
    const [bin, args] = shellCommand(agent, 'ls', { dir: '/home/agent/work; rm -rf ~', mark: 'M:' }, 120_000);
    expect(bin).toBe('sudo');
    expect(args.slice(0, 6)).toEqual(['-n', '-u', 'agent', '--', 'env', '-i']);
    expect(args).toContain('HOME=/home/agent');
    expect(args.slice(-9, -3)).toEqual(['/usr/bin/timeout', '-k', '5', '120', '/bin/bash', '-c']);
    expect(args.at(-3)).toStartWith('exec 3>&2 2>&1; cd -- "$1" 2>/dev/null || ');
    expect(args.at(-3)).toEndWith('; set --; ls');
    expect(args.at(-3)).not.toContain('/home/agent/work');
    expect(args.slice(-2)).toEqual(['bash', '/home/agent/work; rm -rf ~']);
  });

  test("the file scripts run as the agent with the system path, never the agent's own", () => {
    const [bin, args] = scriptCommand(agent, 'true', ['/home/agent/x']);
    expect(bin).toBe('sudo');
    expect(args).toContain('PATH=/usr/bin:/bin');
    expect(args.slice(-5)).toEqual(['/bin/sh', '-c', 'true', 'metro', '/home/agent/x']);
  });
});
