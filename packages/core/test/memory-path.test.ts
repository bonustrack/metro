import { describe, expect, test } from 'bun:test';
import { isMemoryPath, MEMORY_INDEX } from '../src/memory-path.ts';

describe('memory note paths', () => {
  test('follow the box rules: up to 5 folders, no leading dot, a .md file', () => {
    for (const path of [MEMORY_INDEX, 'people.md', 'entities/people/less.md', 'a/b/c/d/e/note.md', 'v1.2_notes-final.md']) expect(isMemoryPath(path)).toBe(true);
    for (const path of ['', 'note.txt', '.hidden.md', '../x.md', 'a/../x.md', 'a//x.md', '/x.md', 'x.md/', 'a/b/c/d/e/f/note.md', '.git/x.md', 'a b.md', 'a\\b.md', `${'a'.repeat(121)}.md`]) {
      expect(isMemoryPath(path)).toBe(false);
    }
  });
});
