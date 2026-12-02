import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  test('lists files, folders and links, never through a link, and names it cannot use only as a count', () => {
    const entries = walkTree(root, 100, ACCESS) ?? [];
    expect(sorted(entries).map(({ path, kind }) => ({ path, kind }))).toEqual([
      { path: 'sub', kind: 'dir' },
      { path: 'MEMORY.md', kind: 'file' },
      { path: 'sub/note.md', kind: 'file' },
      { path: 'key.md', kind: 'link' },
      { path: 'linked', kind: 'link' },
      { path: '', kind: 'odd' },
    ]);
    expect(walkTree(join(dir, 'none'), 100, ACCESS)).toBeNull();
    expect(() => walkTree(root, 2, ACCESS)).toThrow(TreeTooLarge);
  });

  test('reads a file only when it is a plain file inside the folder', () => {
    const read = readTree(root, [{ path: 'MEMORY.md', size: 5 }, { path: 'key.md', size: 6 }, { path: 'linked/note.md', size: 18 }, { path: 'gone.md', size: 1 }], ACCESS);
    expect(Object.fromEntries([...read].map(([path, bytes]) => [path, bytes.toString('utf8')]))).toEqual({ 'MEMORY.md': 'index' });
    expect(() => readTree(root, [{ path: '../secret.txt', size: 6 }], ACCESS)).toThrow(TreeRefused);
  });

  const node = Bun.which('node');
  test.skipIf(node === null)('the same scripts run under node, not only bun', () => {
    const access: TreeAccess = { user: null, runtime: node ?? '' };
    expect((walkTree(root, 100, access) ?? []).map((entry) => entry.path)).toContain('sub/note.md');
    expect([...readTree(root, [{ path: 'MEMORY.md', size: 5 }, { path: 'key.md', size: 6 }], access).keys()]).toEqual(['MEMORY.md']);
  });

  test('runs by an absolute path, never the node or bun first on the PATH', () => {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    for (const name of ['node', 'bun']) fake(join('bin', name), 'printf "f\\t5\\t../../agents/agent-key.json"');
    const before = process.env.PATH;
    process.env.PATH = `${bin}:${before ?? ''}`;
    try {
      expect((walkTree(root, 100, ACCESS) ?? []).map((entry) => entry.path)).toContain('MEMORY.md');
    } finally {
      process.env.PATH = before;
    }
  });
});

describe('everything the script answers is hostile until checked', () => {
  test('a listing that names a path outside the folder, or any path metro will not use, is refused whole', () => {
    for (const line of ['f\\t5\\t../../agents/agent-key.json', 'f\\t5\\t/etc/passwd', 'f\\t5\\ta//b.md', 'f\\t5\\ta/./b.md', 'f\\t5\\tback\\\\\\\\slash.md', 'f\\t5\\tx\\001y.md', 'q\\t5\\ta.md', 'f\\t-1\\ta.md'])
      expect(() => walkTree(root, 100, { user: null, runtime: fake('walk', `printf '${line}'`) })).toThrow(TreeRefused);
  });

  test('an answer too large is cut and refused, never held', () => {
    expect(() => walkTree(root, 100, { user: null, runtime: fake('walk', 'exec head -c 50000 /dev/zero'), listingMax: 4096 })).toThrow(TreeTooLarge);
    expect(() => readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('read', 'exec head -c 50000 /dev/zero') }, 4096)).toThrow(TreeTooLarge);
    expect(() => readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('read', 'printf "99999999999\\n"') })).toThrow(TreeRefused);
    expect(() => readTree(root, [{ path: 'MEMORY.md', size: 5 }], { user: null, runtime: fake('read', 'printf "100\\n"; head -c 100 /dev/zero') }, 50)).toThrow(TreeTooLarge);
  });

  test('a path is relative, plain and inside', () => {
    for (const ok of ['a.md', 'a/b/c.md', 'a b/c-d_e.md']) expect(safeRelative(ok)).toBe(true);
    for (const bad of ['', '/a.md', 'a//b', './a', 'a/..', '..', 'a\\b', 'a\u0000b', 'a\nb', 'x'.repeat(5000)]) expect(safeRelative(bad)).toBe(false);
  });
});
