import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePatch } from '../src/computer/patch-parse.ts';
import { ComputerSession, computerModeOf } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import { freshHome, localHost, runsAsRoot, textOf } from './computer-host.ts';

const home = freshHome();
const host = localHost(home);
const at = (path: string): string => join(home, path);
const patch = (...lines: string[]): string => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n');
const apply = (input: unknown, mode: 'base' | 'codex' = 'codex') => runComputerTool('apply_patch', { input }, new ComputerSession(mode), host);
const put = (path: string, text: string): void => {
  mkdirSync(join(at(path), '..'), { recursive: true });
  writeFileSync(at(path), text);
};
const read = (path: string): string => readFileSync(at(path), 'utf8');

afterAll(() => {
  if (existsSync(at('locked'))) chmodSync(at('locked'), 0o755);
  rmSync(home, { recursive: true, force: true });
});

describe('the computer mode from the header', () => {
  test('no value means off, codex asks for the Codex tools, and anything else gets the base tools', () => {
    expect(computerModeOf(undefined)).toBeNull();
    expect(computerModeOf('  ')).toBeNull();
    expect(computerModeOf('codex')).toBe('codex');
    expect(computerModeOf(' Codex ')).toBe('codex');
    expect(computerModeOf('1')).toBe('base');
    expect(computerModeOf('claude')).toBe('base');
  });

  test('apply_patch is an unknown tool outside a Codex session', async () => {
    expect(textOf(await apply(patch('*** Add File: x.txt', '+x'), 'base'))).toBe('unknown tool: apply_patch');
    expect(existsSync(at('x.txt'))).toBe(false);
  });
});

describe('reading a patch', () => {
  test("Codex's grammar: add, delete, update with a move and hunks, and the end of file mark", () => {
    const ops = parsePatch(patch('*** Add File: a.txt', '+one', '+two', '*** Delete File: b.txt', '*** Update File: c.py', '*** Move to: d.py', '@@ def f():', ' keep', '-old', '+new', '*** End of File'));
    expect(ops).toEqual([
      { kind: 'add', path: 'a.txt', content: 'one\ntwo\n' },
      { kind: 'delete', path: 'b.txt' },
      { kind: 'update', path: 'c.py', moveTo: 'd.py', chunks: [{ context: 'def f():', oldLines: ['keep', 'old'], newLines: ['keep', 'new'], eof: true }] },
    ]);
  });

  test('a patch that is not one is refused before anything is read', async () => {
    for (const input of ['*** Add File: x\n+x', '*** Begin Patch\n*** Add File: x\n+x', patch(), patch('*** Rename File: x'), patch('*** Update File: x'), patch('*** Update File: x', 'junk')]) {
      const result = await apply(input);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toEndWith('nothing changed');
    }
    expect((await apply(42)).isError).toBe(true);
  });
});

describe('applying a patch as the agent', () => {
  test('adds, updates, moves and deletes, and answers as Codex does', async () => {
    put('p/keep.txt', 'one\ntwo\nthree\n');
    put('p/old.txt', 'alpha\nbeta\n');
    put('p/gone.txt', 'bye\n');
    const result = await apply(
      patch(
        '*** Add File: p/new/made.txt',
        '+hello',
        '*** Update File: p/keep.txt',
        '@@',
        ' one',
        '-two',
        '+TWO',
        ' three',
        '*** Update File: p/old.txt',
        '*** Move to: p/moved.txt',
        '@@',
        '-beta',
        '+gamma',
        '*** Delete File: ~/p/gone.txt',
      ),
    );
    expect(textOf(result)).toBe(['Success. Updated the following files:', `A ${at('p/new/made.txt')}`, `M ${at('p/keep.txt')}`, `M ${at('p/moved.txt')}`, `D ${at('p/gone.txt')}`].join('\n'));
    expect(read('p/new/made.txt')).toBe('hello\n');
    expect(read('p/keep.txt')).toBe('one\nTWO\nthree\n');
    expect(read('p/moved.txt')).toBe('alpha\ngamma\n');
    expect(existsSync(at('p/old.txt'))).toBe(false);
    expect(existsSync(at('p/gone.txt'))).toBe(false);
  });

  test('a hunk is found after its @@ context line, through trailing spaces and typographic dashes, and a bare addition goes at the end', async () => {
    put('q/f.py', 'def a():\n    return 1\ndef b():\n    return 1   \nx = "a – b"\n');
    const result = await apply(patch('*** Update File: q/f.py', '@@ def b():', '-    return 1', '+    return 2', '@@', '-x = "a - b"', '+x = "c"', '@@', '+# end'));
    expect(result.isError).toBeUndefined();
    expect(read('q/f.py')).toBe('def a():\n    return 1\ndef b():\n    return 2\nx = "c"\n# end\n');
  });

  test('one hunk that does not match fails the whole patch and changes nothing', async () => {
    put('r/first.txt', 'a\n');
    put('r/second.txt', 'b\n');
    const result = await apply(patch('*** Update File: r/first.txt', '@@', '-a', '+A', '*** Add File: r/third.txt', '+c', '*** Update File: r/second.txt', '@@', '-nope', '+B'));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(`apply_patch: a hunk of ${at('r/second.txt')} does not match: these lines were not found:\nnope; nothing changed`);
    expect(read('r/first.txt')).toBe('a\n');
    expect(read('r/second.txt')).toBe('b\n');
    expect(existsSync(at('r/third.txt'))).toBe(false);
  });

  test('deleting or updating a file that is not there fails and changes nothing', async () => {
    put('s/here.txt', 'x\n');
    for (const lines of [['*** Delete File: s/missing.txt'], ['*** Update File: s/missing.txt', '@@', '-x', '+y']]) {
      const result = await apply(patch('*** Add File: s/added.txt', '+x', ...lines));
      expect(textOf(result)).toBe(`apply_patch: no such file: ${at('s/missing.txt')}; nothing changed`);
    }
    expect(existsSync(at('s/added.txt'))).toBe(false);
  });

  test('later hunks see what earlier ones in the same patch wrote', async () => {
    const result = await apply(patch('*** Add File: t/n.txt', '+one', '*** Update File: t/n.txt', '@@', '-one', '+two'));
    expect(textOf(result)).toBe(['Success. Updated the following files:', `A ${at('t/n.txt')}`, `M ${at('t/n.txt')}`].join('\n'));
    expect(read('t/n.txt')).toBe('two\n');
  });

  test.if(!runsAsRoot)('a file the agent may not write is an error that says what was already done', async () => {
    put('locked/f.txt', 'a\n');
    chmodSync(at('locked'), 0o555);
    const result = await apply(patch('*** Update File: locked/f.txt', '@@', '-a', '+b'));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('The patch was applied only in part. Already done: nothing');
    expect(read('locked/f.txt')).toBe('a\n');
  });
});
