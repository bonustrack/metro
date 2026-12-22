import { expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const APP_SRC = join(ROOT, 'apps/app/src');
const CLIENT_SRC = join(ROOT, 'packages/client/src');
const CORE = join(ROOT, 'packages/core');
const CORE_EXPORTS = (JSON.parse(readFileSync(join(CORE, 'package.json'), 'utf8')) as { exports: Record<string, string> }).exports;
const PLATFORMS = ['', '.web', '.native', '.android', '.ios'];
const BUILTINS = new Set(builtinModules);
const SPECIFIERS = [/^\s*(?:import|export)\s+(?!type\s)[^;]*?\sfrom\s+['"]([^'"]+)['"]/gms, /^\s*import\s+['"]([^'"]+)['"]/gm, /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g];

const sourcesIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourcesIn(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

const variants = (base: string): string[] =>
  PLATFORMS.flatMap((platform) => ['.ts', '.tsx'].map((ext) => `${base}${platform}${ext}`)).filter((path) => existsSync(path));

function targetsOf(file: string, spec: string): string[] {
  if (spec.startsWith('.')) return variants(resolve(dirname(file), spec).replace(/\.js$/, ''));
  if (spec.startsWith('@metro-labs/client/')) return variants(join(CLIENT_SRC, spec.slice('@metro-labs/client/'.length)));
  if (spec.startsWith('@metro-labs/core/')) {
    const target = CORE_EXPORTS[`./${spec.slice('@metro-labs/core/'.length)}`];
    return target === undefined ? [] : [join(CORE, target)];
  }
  return [];
}

const specifiersOf = (file: string): string[] => {
  const text = readFileSync(file, 'utf8');
  return SPECIFIERS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1] ?? ''));
};

function nodeImports(): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  const queue = sourcesIn(APP_SRC);
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of specifiersOf(file)) {
      if (spec.startsWith('node:') || BUILTINS.has(spec)) found.push(`${file.slice(ROOT.length)} imports ${spec}`);
      queue.push(...targetsOf(file, spec));
    }
  }
  return found;
}

test('nothing the app bundles for the web or the phone imports a Node module, which the phone bundle cannot resolve', () => {
  expect(nodeImports()).toEqual([]);
});
