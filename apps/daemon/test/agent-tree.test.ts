import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentTimeout } from '../src/agent-user/agent-async.ts';
import { readTree, safeRelative, TreeRefused, TreeTooLarge, walkTree, type TreeAccess } from '../src/agent-user/agent-tree.ts';

let dir = '';
let root = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-agent-tree-'));
  root = join(dir, 'memory');
  mkdirSync(join(root, 'sub'), { recursive: true });
  mkdirSync(join(dir, 'outside'));
  writeFileSync(join(dir, 'secret.txt'), 'SECRET');
  writeFileSync(join(dir, 'outside', 'note.md'), 'SECRET IN A FOLDER');
  writeFileSync(join(root, 'MEMORY.md'), 'index');
  writeFileSync(join(root, 'sub', 'note.md'), 'a note');
  writeFileSync(join(root, 'sub', 'tab\tand\nnewline.md'), 'odd name');
  symlinkSync(join(dir, 'secret.txt'), join(root, 'key.md'));
  symlinkSync(join(dir, 'outside'), join(root, 'linked'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const ACCESS: TreeAccess = { user: null };
const sorted = <T extends { path: string; kind: string }>(items: T[]): T[] => [...items].sort((a, b) => (a.kind + a.path < b.kind + b.path ? -1 : 1));

function fake(name: string, body: string): string {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

describe('the memory folder is read without following links', () => {
  test('lists files, folders and links, never through a link, and names it cannot use only as a count', async () => {
    const entries = (await walkTree(root, 100, ACCESS)) ?? [];
    expect(sorted(entries).map(({ path, kind }) => ({ path, kind }))).toEqual([
      { path: 'sub', kind: 'dir' },
      { path: 'MEMORY.md', kind: 'file' },
      { path: 'sub/note.md', kind: 'file' },
      { path: 'key.md', kind: 'link' },
      { path: 'linked', kind: 'link' },
      { path: '', kind: 'odd' },
    ]);
    expect(await walkTree(join(dir, 'none'), 100, ACCESS)).toBeNull();
    await expect(walkTree(root, 2, ACCESS)).rejects.toThrow(TreeTooLarge);
  });

  test('reads a file only when it is a plain file inside the folder', async () => {
    const read = await readTree(root, [{ path: 'MEMORY.md', size: 5 }, { path: 'key.md', size: 6 }, { path: 'linked/note.md', size: 18 }, { path: 'gone.md', size: 1 }], ACCESS);
    expect(Object.fromEntries([...read].map(([path, bytes]) => [path, bytes.toString('utf8')]))).toEqual({ 'MEMORY.md': 'index' });
    await expect(readTree(root, [{ path: '../secret.txt', size: 6 }], ACCESS)).rejects.toThrow(TreeRefused);
  });

  test('a FIFO is listed as something else and never opened for reading, and the daemon keeps running meanwhile', async () => {
    expect(spawnSync('/usr/bin/mkfifo', [join(root, 'pipe.md')]).status).toBe(0);
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 5);
    try {
      const entries = (await walkTree(root, 100, ACCESS)) ?? [];
      expect(entries.find((entry) => entry.path === 'pipe.md')?.kind).toBe('other');
      const read = await readTree(root, [{ path: 'pipe.md', size: 0 }, { path: 'MEMORY.md', size: 5 }], ACCESS);
      expect([...read.keys()]).toEqual(['MEMORY.md']);
      const slow = readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('slow', 'sleep 0.3; printf "x\\n"') });
      const before = ticks;
      expect([...(await slow).keys()]).toEqual([]);
      expect(ticks).toBeGreaterThan(before + 5);
    } finally {
      clearInterval(timer);
    }
  });

  const node = Bun.which('node');
  test.skipIf(node === null)('the same scripts run under node, not only bun', async () => {
    const access: TreeAccess = { user: null, runtime: node ?? '' };
    expect(((await walkTree(root, 100, access)) ?? []).map((entry) => entry.path)).toContain('sub/note.md');
    expect([...(await readTree(root, [{ path: 'MEMORY.md', size: 5 }, { path: 'key.md', size: 6 }], access)).keys()]).toEqual(['MEMORY.md']);
  });

  test('runs by an absolute path, never the node or bun first on the PATH', async () => {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    for (const name of ['node', 'bun']) fake(join('bin', name), 'printf "f\\t5\\t../../agents/agent-key.json"');
    const before = process.env.PATH;
    process.env.PATH = `${bin}:${before ?? ''}`;
    try {
      expect(((await walkTree(root, 100, ACCESS)) ?? []).map((entry) => entry.path)).toContain('MEMORY.md');
    } finally {
      process.env.PATH = before;
    }
  });
});

describe('everything the script answers is hostile until checked', () => {
  test('a listing that names a path outside the folder, or any path metro will not use, is refused whole', async () => {
    for (const line of ['f\\t5\\t../../agents/agent-key.json', 'f\\t5\\t/etc/passwd', 'f\\t5\\ta//b.md', 'f\\t5\\ta/./b.md', 'f\\t5\\tback\\\\\\\\slash.md', 'f\\t5\\tx\\001y.md', 'q\\t5\\ta.md', 'f\\t-1\\ta.md'])
      await expect(walkTree(root, 100, { user: null, runtime: fake('walk', `printf '${line}'`) })).rejects.toThrow(TreeRefused);
  });

  test('an answer too large, or too slow, ends the reader and is refused, never held', async () => {
    await expect(walkTree(root, 100, { user: null, runtime: fake('walk', 'exec head -c 50000 /dev/zero'), listingMax: 4096 })).rejects.toThrow(TreeTooLarge);
    await expect(readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('read', 'exec head -c 50000 /dev/zero') }, 4096)).rejects.toThrow(TreeTooLarge);
    await expect(readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('read', 'printf "99999999999\\n"') })).rejects.toThrow(TreeRefused);
    await expect(readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('read', 'printf "100\\n"; head -c 100 /dev/zero') }, 50)).rejects.toThrow(TreeTooLarge);
    const started = Date.now();
    await expect(walkTree(root, 100, { user: null, runtime: fake('walk', 'exec sleep 30'), timeoutMs: 200 })).rejects.toThrow(AgentTimeout);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test('a path is relative, plain and inside', () => {
    for (const ok of ['a.md', 'a/b/c.md', 'a b/c-d_e.md']) expect(safeRelative(ok)).toBe(true);
    for (const bad of ['', '/a.md', 'a//b', './a', 'a/..', '..', 'a\\b', 'a\u0000b', 'a\nb', 'x'.repeat(5000)]) expect(safeRelative(bad)).toBe(false);
  });
});
