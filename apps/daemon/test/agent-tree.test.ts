import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTree, TreeTooLarge, walkTree, type TreeAccess } from '../src/agent-user/agent-tree.ts';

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
  writeFileSync(join(root, 'sub', 'tab\tand\nnewline.md'), 'odd name');
  symlinkSync(join(dir, 'secret.txt'), join(root, 'key.md'));
  symlinkSync(join(dir, 'outside'), join(root, 'linked'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const sorted = <T extends { path: string }>(items: T[]): T[] => [...items].sort((a, b) => (a.path < b.path ? -1 : 1));

function checks(access: TreeAccess): void {
  const entries = walkTree(root, 100, access) ?? [];
  expect(sorted(entries).map(({ path, kind }) => ({ path, kind }))).toEqual([
    { path: 'MEMORY.md', kind: 'file' },
    { path: 'key.md', kind: 'link' },
    { path: 'linked', kind: 'link' },
    { path: 'sub', kind: 'dir' },
    { path: 'sub/tab\tand\nnewline.md', kind: 'file' },
  ]);
  const read = readTree(root, [{ path: 'MEMORY.md', size: 5 }, { path: 'key.md', size: 6 }, { path: 'linked/note.md', size: 18 }, { path: 'sub/tab\tand\nnewline.md', size: 8 }, { path: 'gone.md', size: 1 }, { path: '../secret.txt', size: 6 }], access);
  expect(Object.fromEntries([...read].map(([path, bytes]) => [path, bytes.toString('utf8')]))).toEqual({ 'MEMORY.md': 'index', 'sub/tab\tand\nnewline.md': 'odd name' });
  expect(walkTree(join(dir, 'none'), 100, access)).toBeNull();
  expect(() => walkTree(root, 2, access)).toThrow(TreeTooLarge);
}

describe('the memory folder is read without following links', () => {
  test('by the script that runs as the agent on a box', () => {
    checks({ user: null });
  });
});
