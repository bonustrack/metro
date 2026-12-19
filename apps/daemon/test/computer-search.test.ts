import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { globMatches } from '../src/computer/glob.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import { freshHome, localHost, ripgrepDir, SYSTEM_PATH, textOf } from './computer-host.ts';

const home = freshHome();
const at = (path: string): string => join(home, path);
const tools = freshHome();
const rg = ripgrepDir(tools);
const datedFind = spawnSync('find', ['.', '-maxdepth', '0', '-printf', ''], { cwd: home }).status === 0;
const engines: [string, string, boolean][] = [['grep and find', SYSTEM_PATH, datedFind]];
if (rg !== null) engines.push(['ripgrep', `${rg}:${SYSTEM_PATH}`, true]);

const FILES: Record<string, string> = {
  'src/a.ts': 'const alpha = 1\nconst beta = 2\n',
  'src/deep/b.ts': 'export const Alpha = 3\n',
  'src/c.md': 'alpha in docs\n',
  '.hidden/h.ts': 'alpha hidden\n',
  '.git/config': 'alpha in git\n',
  'top.ts': 'nothing here\n',
};

beforeAll(() => {
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), text);
  }
  mkdirSync(at('many'));
  for (let i = 0; i < 105; i += 1) writeFileSync(at(`many/f${String(i).padStart(3, '0')}.txt`), 'x\n');
  const now = Date.now() / 1000;
  Object.keys(FILES).forEach((path, i) => {
    utimesSync(at(path), now - 1000 + i * 10, now - 1000 + i * 10);
  });
});

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(tools, { recursive: true, force: true });
});

describe('glob patterns', () => {
  test('a pattern with no slash matches the file name at any depth, one with a slash the path from the folder', () => {
    expect(globMatches('*.ts', 'src/deep/b.ts')).toBe(true);
    expect(globMatches('src/*.ts', 'src/deep/b.ts')).toBe(false);
    expect(globMatches('src/**/*.ts', 'src/deep/b.ts')).toBe(true);
    expect(globMatches('**/*.ts', 'top.ts')).toBe(true);
    expect(globMatches('/top.ts', 'top.ts')).toBe(true);
    expect(globMatches('/top.ts', 'src/top.ts')).toBe(false);
    expect(globMatches('src/', 'src/deep/b.ts')).toBe(true);
    expect(globMatches('*.{ts,md}', 'src/c.md')).toBe(true);
  });
});

for (const [engine, path, dated] of engines) {
  const host = localHost(home, path);
  const call = (name: string, args: Record<string, unknown>) => runComputerTool(name, args, new ComputerSession(), host);
  const listed = async (name: string, args: Record<string, unknown>): Promise<string[]> => textOf(await call(name, args)).split('\n');

  describe(`glob with ${engine}`, () => {
    test('finds files by pattern, hidden ones too, never in .git', async () => {
      const all = ['.hidden/h.ts', 'src/a.ts', 'src/deep/b.ts', 'top.ts'].map(at);
      expect((await listed('glob', { pattern: '**/*.ts' })).sort()).toEqual(all);
      expect((await listed('glob', { pattern: '*.ts' })).sort()).toEqual(all);
      expect(await listed('glob', { pattern: 'src/*.ts' })).toEqual([at('src/a.ts')]);
      expect((await listed('glob', { pattern: '*.{ts,md}', path: 'src' })).sort()).toEqual(['src/a.ts', 'src/c.md', 'src/deep/b.ts'].map(at));
      expect(await listed('glob', { pattern: 'config' })).toEqual([`No files match config in ${home}.`]);
    });

    test.if(dated)('the files changed last come first', async () => {
      expect(await listed('glob', { pattern: '*.ts' })).toEqual(['top.ts', '.hidden/h.ts', 'src/deep/b.ts', 'src/a.ts'].map(at));
    });

    test('at most 100 paths, and the answer says how many more match', async () => {
      const lines = await listed('glob', { pattern: '*.txt', path: '~/many' });
      expect(lines).toHaveLength(101);
      expect(lines.at(-1)).toBe('[5 more files match: the 100 changed last are shown; narrow the pattern or the folder]');
    });

    test('a missing folder, a file and a bad pattern are errors', async () => {
      expect(textOf(await call('glob', { pattern: '*', path: 'nowhere' }))).toBe(`glob: no such file: ${at('nowhere')}`);
      expect(textOf(await call('glob', { pattern: '*', path: 'top.ts' }))).toBe(`glob: ${at('top.ts')} is not a folder`);
      expect((await call('glob', { pattern: '' })).isError).toBe(true);
    });
  });

  describe(`grep with ${engine}`, () => {
    test('lists the files that match by default, hidden ones too, never in .git', async () => {
      expect(await listed('grep', { pattern: 'alpha' })).toEqual(['.hidden/h.ts', 'src/a.ts', 'src/c.md'].map(at));
      expect(await listed('grep', { pattern: 'alpha', '-i': true, glob: '*.ts' })).toEqual(['.hidden/h.ts', 'src/a.ts', 'src/deep/b.ts'].map(at));
    });

    test('content mode numbers the lines and shows context, count mode counts per file', async () => {
      const file = at('src/a.ts');
      expect(await listed('grep', { pattern: 'beta', path: 'src/a.ts', output_mode: 'content' })).toEqual([`${file}:2:const beta = 2`]);
      expect(await listed('grep', { pattern: 'beta', path: 'src/a.ts', output_mode: 'content', '-B': 1 })).toEqual([`${file}-1-const alpha = 1`, `${file}:2:const beta = 2`]);
      expect(await listed('grep', { pattern: 'beta', path: 'src/a.ts', output_mode: 'content', '-n': false })).toEqual([`${file}:const beta = 2`]);
      expect(await listed('grep', { pattern: 'const', path: 'src', output_mode: 'count' })).toEqual([`${file}:2`, `${at('src/deep/b.ts')}:1`]);
    });

    test('head_limit keeps the first lines and says how many more there are', async () => {
      expect(await listed('grep', { pattern: 'x', path: 'many', head_limit: 2 })).toEqual([at('many/f000.txt'), at('many/f001.txt'), '[103 more lines: raise head_limit to see them]']);
    });

    test('no match says so, and a bad pattern or a missing path is an error', async () => {
      expect(textOf(await call('grep', { pattern: 'zzz', path: 'src' }))).toBe(`No matches for zzz in ${at('src')}.`);
      expect((await call('grep', { pattern: '(' })).isError).toBe(true);
      expect(textOf(await call('grep', { pattern: 'a', path: 'nowhere' }))).toBe(`grep: no such file: ${at('nowhere')}`);
      for (const bad of [{ pattern: 'a', output_mode: 'lines' }, { pattern: 'a', '-C': -1 }, { pattern: 'a', head_limit: 0 }, { pattern: 'a', '-i': 'yes' }])
        expect((await call('grep', bad)).isError).toBe(true);
    });
  });
}
