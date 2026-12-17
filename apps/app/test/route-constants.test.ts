import { describe, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(import.meta.dir, '..', 'src');
const AT_LOAD = /^(?:export )?const [^=]+= .*routeHash\(\{ kind: '(?!admin)/;

describe('links to a page of the organization', () => {
  test('none is built once when a file loads, since the organization can change after', () => {
    const found: string[] = [];
    for (const file of new Glob('**/*.{ts,tsx}').scanSync(SRC)) {
      const lines = readFileSync(join(SRC, file), 'utf8').split('\n');
      for (const line of lines) if (AT_LOAD.test(line) && !line.includes('=>')) found.push(`${file}: ${line.trim()}`);
    }
    expect(found).toEqual([]);
  });
});
