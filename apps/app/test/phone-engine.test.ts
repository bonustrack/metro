import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOTS = ['../src', '../../../packages/client/src'].map((path) => fileURLToPath(new URL(path, import.meta.url)));
const MISSING = /\.throwIfAborted\(|AbortSignal\.any\(/;

test('nothing the phone runs calls an abort signal function React Native does not have', () => {
  const found: string[] = [];
  for (const root of ROOTS)
    for (const file of new Glob('**/*.{ts,tsx}').scanSync(root))
      if (!file.endsWith('.web.ts') && !file.endsWith('.web.tsx') && MISSING.test(readFileSync(`${root}/${file}`, 'utf8'))) found.push(file);
  expect(found).toEqual([]);
});
