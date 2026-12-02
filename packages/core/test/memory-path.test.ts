import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { isMemoryPath, MEMORY_INDEX } from '../src/memory-path.ts';
import { memorySetHash } from '../src/memory-set.ts';

describe('memory note paths', () => {
  test('follow the box rules: up to 5 folders, no leading dot, a .md file', () => {
    for (const path of [MEMORY_INDEX, 'people.md', 'entities/people/less.md', 'a/b/c/d/e/note.md', 'v1.2_notes-final.md']) expect(isMemoryPath(path)).toBe(true);
    for (const path of ['', 'note.txt', '.hidden.md', '../x.md', 'a/../x.md', 'a//x.md', '/x.md', 'x.md/', 'a/b/c/d/e/f/note.md', '.git/x.md', 'a b.md', 'a\\b.md', `${'a'.repeat(121)}.md`]) {
      expect(isMemoryPath(path)).toBe(false);
    }
  });
});

describe('memory sets', () => {
  test('the set hash is the SHA-256 of the [path, sha256] rows sorted by path, whatever order they come in', () => {
    const notes = [{ path: 'b.md', sha256: '1' }, { path: 'a/z.md', sha256: '2' }, { path: 'MEMORY.md', sha256: '3' }];
    const json = JSON.stringify([['MEMORY.md', '3'], ['a/z.md', '2'], ['b.md', '1']]);
    expect(memorySetHash(notes)).toBe(createHash('sha256').update(json).digest('hex'));
    expect(memorySetHash([...notes].reverse())).toBe(memorySetHash(notes));
    expect(memorySetHash([])).toBe(createHash('sha256').update('[]').digest('hex'));
  });
});
