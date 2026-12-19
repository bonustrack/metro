import type { Chunk } from './patch-parse.js';

const DASHES = /[\u2010-\u2015\u2212]/g;
const SINGLE_QUOTES = /[\u2018-\u201B]/g;
const DOUBLE_QUOTES = /[\u201C-\u201F]/g;
const SPACES = /[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g;

const normalized = (line: string): string => line.trim().replace(DASHES, '-').replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"').replace(SPACES, ' ');

const LEVELS: ((a: string, b: string) => boolean)[] = [
  (a, b) => a === b,
  (a, b) => a.trimEnd() === b.trimEnd(),
  (a, b) => a.trim() === b.trim(),
  (a, b) => normalized(a) === normalized(b),
];

export function seek(lines: readonly string[], pattern: readonly string[], start: number, eof: boolean): number | null {
  if (pattern.length === 0) return start;
  if (pattern.length > lines.length) return null;
  const last = lines.length - pattern.length;
  const from = eof ? last : start;
  for (const same of LEVELS)
    for (let at = from; at <= last; at += 1) if (pattern.every((line, i) => same(lines[at + i] ?? '', line))) return at;
  return null;
}

type Replacement = [number, number, readonly string[]];

function placeChunk(lines: readonly string[], chunk: Chunk, at: number): Replacement | string {
  if (chunk.oldLines.length === 0) return [lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, chunk.newLines];
  let pattern: readonly string[] = chunk.oldLines;
  let next: readonly string[] = chunk.newLines;
  let found = seek(lines, pattern, at, chunk.eof);
  if (found === null && pattern.at(-1) === '') {
    pattern = pattern.slice(0, -1);
    if (next.at(-1) === '') next = next.slice(0, -1);
    found = seek(lines, pattern, at, chunk.eof);
  }
  return found === null ? `these lines were not found:\n${chunk.oldLines.join('\n')}` : [found, pattern.length, next];
}

export function patchedText(text: string, chunks: readonly Chunk[]): string | { failed: string } {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const replacements: Replacement[] = [];
  let at = 0;
  for (const chunk of chunks) {
    if (chunk.context !== null) {
      const found = seek(lines, [chunk.context], at, false);
      if (found === null) return { failed: `the context line was not found: ${chunk.context}` };
      at = found + 1;
    }
    const placed = placeChunk(lines, chunk, at);
    if (typeof placed === 'string') return { failed: placed };
    replacements.push(placed);
    if (chunk.oldLines.length > 0) at = placed[0] + placed[1];
  }
  for (const [start, length, next] of replacements.sort((a, b) => b[0] - a[0])) lines.splice(start, length, ...next);
  if (lines.at(-1) !== '') lines.push('');
  return lines.join('\n');
}
