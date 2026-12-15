import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { AgentOutputTooLarge, AgentTimeout, runAs } from '../src/agent-user/agent-async.ts';
import { agentStatOf, direntsOf, realPathOf, streamAsAgent } from '../src/agent-user/agent-fs.ts';
import { shAsSync } from '../src/agent-user/agent-sync.ts';
import { copyIntoHome, cutHomeFile, moveHome, receiveHomeFile, receiveNewHomeFile, removeHome, removeHomeFiles, replaceHomeFile, sweepHome, writeHomeText } from '../src/agent-user/home-fs.ts';
import { placePythonCommand } from '../src/agent-user/python-command.ts';
import type { AgentUser } from '../src/agent-user/user.ts';

const TOOLS = ['sh', 'bash', 'dash', 'env', 'cat', 'mkdir', 'mktemp', 'chmod', 'touch', 'mv', 'rm', 'dirname', 'realpath', 'head', 'tail', 'wc', 'tr', 'find', 'stat', 'test', 'kill', 'crontab', 'tmux', 'timeout', 'curl', 'printf'];
const LIMITS = { timeoutMs: 10_000, outputMax: 1024 * 1024 };

let dir = '';
let home = '';
let bin = '';
let agent: AgentUser;
let priorPath: string | undefined;

function script(path: string, body: string): void {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

const sudo = (body: string): void => {
  script(join(bin, 'sudo'), body);
};

const ran = (): string[] => (existsSync(join(dir, 'ran')) ? readFileSync(join(dir, 'ran'), 'utf8').trim().split('\n') : []);

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'metro-agent-commands-')));
  home = join(dir, 'home');
  bin = join(dir, 'bin');
  mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  mkdirSync(bin);
  for (const tool of TOOLS) script(join(home, '.local', 'bin', tool), `echo ${tool} >> "${join(dir, 'ran')}"\nexit 99`);
  sudo('[ "$1" = -n ] && [ "$2" = -u ] && [ "$3" = agent ] && [ "$4" = -- ] || exit 97\nshift 4\nexec "$@"');
  agent = { name: 'agent', uid: process.getuid?.() ?? 1001, gid: process.getgid?.() ?? 1001, home };
  priorPath = process.env.PATH;
  process.env.PATH = `${bin}:${priorPath ?? '/usr/bin:/bin'}`;
});

afterEach(() => {
  process.env.PATH = priorPath;
  rmSync(dir, { recursive: true, force: true });
});

describe("the daemon's own commands as the agent never run a program the agent put on its path", () => {
  test('writing, moving and removing in the home', () => {
    const note = join(home, 'notes', 'a.md');
    writeHomeText(note, 'hi', 0o640, undefined, agent);
    expect(readFileSync(note, 'utf8')).toBe('hi');
    moveHome(note, join(home, 'b.md'), agent);
    writeHomeText(join(home, 'c.md'), 'c', 0o600, undefined, agent);
    removeHomeFiles([join(home, 'c.md')], agent);
    removeHome(join(home, 'notes'), true, agent);
    expect([existsSync(join(home, 'b.md')), existsSync(join(home, 'c.md')), existsSync(join(home, 'notes'))]).toEqual([true, false, false]);
    expect(ran()).toEqual([]);
  });

  test('streaming a file in, sharing a file and sweeping old ones', async () => {
    await receiveHomeFile(join(home, 'in', 'big.jsonl'), Readable.from([Buffer.from('{"a":1}\n')]), 0o600, agent);
    expect(readFileSync(join(home, 'in', 'big.jsonl'), 'utf8')).toBe('{"a":1}\n');
    expect(await copyIntoHome(join(home, 'in', 'big.jsonl'), join(home, 'out', 'copy.jsonl'), home, 1024, agent)).toBe(8);
    expect(readFileSync(join(home, 'out', 'copy.jsonl'), 'utf8')).toBe('{"a":1}\n');
    expect(await sweepHome(join(home, 'out'), 60, 60, agent)).toBe(0);
    expect(ran()).toEqual([]);
  });

  test('cutting the start off a file and putting the rest in its place, never through a link', async () => {
    const file = join(home, 'project', 'main.jsonl');
    mkdirSync(join(home, 'project'));
    writeFileSync(file, 'abcdefghij');
    const temp = await cutHomeFile(file, 4, 6, agent);
    expect(readFileSync(temp, 'utf8')).toBe('efghij');
    replaceHomeFile(temp, file, agent);
    expect(readFileSync(file, 'utf8')).toBe('efghij');
    await expect(cutHomeFile(file, 2, 3, agent)).rejects.toThrow('could not be copied');
    symlinkSync(file, join(home, 'project', 'link.jsonl'));
    await expect(cutHomeFile(join(home, 'project', 'link.jsonl'), 0, 6, agent)).rejects.toThrow('could not be copied');
    writeFileSync(join(home, 'project', 'next'), 'x');
    expect(() => {
      replaceHomeFile(join(home, 'project', 'next'), join(home, 'project', 'link.jsonl'), agent);
    }).toThrow();
    expect(readdirSync(join(home, 'project')).sort()).toEqual(['link.jsonl', 'main.jsonl', 'next']);
    expect(ran()).toEqual([]);
  });

  test('the shared runners, and the python check that looks on the agent path with a shell named by its full path', async () => {
    writeFileSync(join(dir, 'file.txt'), 'content');
    expect(shAsSync(agent, 'cat -- "$1"', [join(dir, 'file.txt')], LIMITS).stdout.toString('utf8')).toBe('content');
    expect((await runAs(agent, 'kill', ['-0', String(process.pid)], LIMITS)).status).toBe(0);
    placePythonCommand(agent, '/bin/sh');
    expect(ran()).toEqual([]);
  });
});

describe('what the agent side answers is not trusted', () => {
  test('a run that answers too much or never ends is cut, even one that ignores a polite stop', async () => {
    sudo('head -c 2000000 /dev/zero');
    expect(() => shAsSync(agent, 'true', [], { timeoutMs: 5_000, outputMax: 1024 })).toThrow(AgentOutputTooLarge);
    await expect(runAs(agent, 'true', [], { timeoutMs: 5_000, outputMax: 1024 })).rejects.toThrow(AgentOutputTooLarge);
    sudo('trap "" TERM\nsleep 30');
    const started = Date.now();
    expect(() => shAsSync(agent, 'true', [], { timeoutMs: 300, outputMax: 1024 })).toThrow(AgentTimeout);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test('a copied size it made up, or a sweep that never ends, is refused', async () => {
    writeFileSync(join(dir, 'src.txt'), 'x');
    for (const said of ['999999', '12abc', '', '-1']) {
      sudo(`printf '%s' '${said}'`);
      await expect(copyIntoHome(join(dir, 'src.txt'), join(home, 'copy.txt'), home, 1024, agent)).rejects.toThrow('could not be copied');
    }
    sudo('head -c 70000 /dev/zero');
    await expect(copyIntoHome(join(dir, 'src.txt'), join(home, 'copy.txt'), home, 1024, agent)).rejects.toThrow('could not be copied');
  });

  test('a folder listing keeps only names that stay in the folder', () => {
    const listing = Buffer.from(['f\tok.md', 'd\t..', 'd\t.', 'f\ta/b', 'f\t', 'x\tbad-kind', 'l\tlink', 'garbage', 'f\ttab\tname'].join('\0'));
    expect(direntsOf(listing).map((e) => [e.name, e.isFile(), e.isDirectory(), e.isSymbolicLink()])).toEqual([
      ['ok.md', true, false, false],
      ['link', false, false, true],
      ['tab\tname', true, false, false],
    ]);
  });

  test('a stat and a real path are checked before use, and the file type comes from the mode, never a translated word', () => {
    const stat = agentStatOf('12 1790000000 81a4\n', '/home/agent/x');
    expect([stat.size, stat.mtimeMs, stat.mode & 0o777, stat.isFile()]).toEqual([12, 1790000000000, 0o644, true]);
    expect(agentStatOf('0 1790000000 41ed', '/home/agent/d').isDirectory()).toBe(true);
    expect(agentStatOf('0 1790000000 a1ff', '/home/agent/l').isSymbolicLink()).toBe(true);
    expect(agentStatOf('0 1790000000 11a4', '/home/agent/p').isFile()).toBe(false);
    for (const out of ['', 'x 1 81a4', '12 1790000000 81a4 regular file', '12 1790000000 81a4 Normale Datei', '12 1790000000 81a4; rm -rf /', '1 2'])
      expect(() => agentStatOf(out, '/home/agent/x')).toThrow('will not use');
    expect(realPathOf('/home/agent/x\n', '/home/agent/x')).toBe('/home/agent/x');
    for (const out of ['relative/x\n', '/a\nb\n', '/a\0b', '']) expect(() => realPathOf(out, '/home/agent/x')).toThrow('will not use');
  });
});

function collect(stream: Readable): Promise<{ text: string; error: string | null }> {
  return new Promise((resolve) => {
    let text = '';
    stream.on('data', (chunk: Buffer) => {
      text += chunk.toString('utf8');
    });
    stream.on('end', () => {
      resolve({ text, error: null });
    });
    stream.on('error', (err) => {
      resolve({ text, error: err.message });
    });
  });
}

describe('a copy that stops is cut and fails, never ends as if it were whole', () => {
  test('a whole file read as the agent streams and ends', async () => {
    writeFileSync(join(dir, 'whole.jsonl'), '{"a":1}\n{"b":2}\n');
    expect(await collect(streamAsAgent(join(dir, 'whole.jsonl'), 1_000, null))).toEqual({ text: '{"a":1}\n{"b":2}\n', error: null });
    expect((await collect(streamAsAgent(join(dir, 'missing.jsonl'), 1_000, null))).error).toContain('could not be read whole');
  });

  test('a read that stops sending is cut after its idle time and errors, with no clean end', async () => {
    const fifo = join(dir, 'pipe.jsonl');
    expect(spawnSync('/usr/bin/mkfifo', [fifo]).status).toBe(0);
    const writer = spawn('/bin/sh', ['-c', 'exec 3>"$1"; printf partial >&3; sleep 10', 'sh', fifo], { stdio: 'ignore' });
    try {
      const started = Date.now();
      const got = await collect(streamAsAgent(fifo, 300, null));
      expect(got.text).toBe('partial');
      expect(got.error).toContain('stopped arriving');
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      writer.kill('SIGKILL');
    }
  });

  test('a fetched file is kept only whole and never over a file already there, as the agent or not', async () => {
    async function* halfway(): AsyncGenerator<Buffer> {
      yield Buffer.from('the first part ');
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('a chunk did not match its hash');
    }
    for (const user of [agent, null]) {
      const target = join(home, user === null ? 'plain' : 'as-agent', 'file.jsonl');
      await expect(receiveNewHomeFile(target, Readable.from(halfway()), 40, 0o600, user)).rejects.toThrow();
      expect(existsSync(target)).toBe(false);
      await expect(receiveNewHomeFile(target, Readable.from([Buffer.from('short')]), 40, 0o600, user)).rejects.toThrow();
      expect(existsSync(target)).toBe(false);
      await receiveNewHomeFile(target, Readable.from([Buffer.from('whole')]), 5, 0o600, user);
      expect(readFileSync(target, 'utf8')).toBe('whole');
      await expect(receiveNewHomeFile(target, Readable.from([Buffer.from('other')]), 5, 0o600, user)).rejects.toThrow();
      expect(readFileSync(target, 'utf8')).toBe('whole');
      expect(readdirSync(join(target, '..'))).toEqual(['file.jsonl']);
    }
    expect(ran()).toEqual([]);
  });

  test('two writers of one new file at once: one keeps its own whole bytes, the other is refused, no temporary file is left', async () => {
    async function* slow(text: string): AsyncGenerator<Buffer> {
      for (const part of [text.slice(0, 3), text.slice(3)]) {
        yield Buffer.from(part);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    const target = join(home, 'race', 'file.jsonl');
    const texts = ['aaaaaa', 'bbbbbb'];
    const results = await Promise.allSettled(texts.map((text) => receiveNewHomeFile(target, Readable.from(slow(text)), 6, 0o600, null)));
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(readFileSync(target, 'utf8')).toBe(texts[results.findIndex((result) => result.status === 'fulfilled')] ?? '');
    expect(readdirSync(join(target, '..'))).toEqual(['file.jsonl']);
  });

  test('an upload that stops arriving is refused, and the writer is stopped before it could keep a cut file', async () => {
    const stalled = new Readable({ read: () => undefined });
    stalled.push('half of it');
    const target = join(home, 'up', 'file.bin');
    const started = Date.now();
    await expect(receiveHomeFile(target, stalled, 0o600, agent, 300)).rejects.toThrow('not kept');
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(existsSync(target)).toBe(false);
    await receiveHomeFile(target, Readable.from([Buffer.from('slow '), Buffer.from('but whole')]), 0o600, agent, 300);
    expect(readFileSync(target, 'utf8')).toBe('slow but whole');
  });
});
