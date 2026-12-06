import { MEMORY_SEARCH_DEFAULT, MEMORY_SEARCH_MAX } from '@metro-labs/http/mcp-server-tools';
import type { CachedNote } from './memory-cache.js';
import { inFolder, isShared, MemoryRefusal, shownPath, targetOf } from './memory-paths.js';
import { cut, linesOf, neutral } from './memory-text.js';
import type { MemoryScope } from './memory-view.js';

const QUERY_MAX = 500;
const WORDS_MAX = 20;
const LINE_MAX = 200;
const LINES_PER_NOTE = 3;
const SEARCH_MS = 2_000;
const YIELD_EVERY = 100;
const FIELD_RE = /^\s*(?:name|description|aliases)\s*:/;
const WORD_RE = /"([^"]+)"|(\S+)/g;

interface Hit {
  tier: number;
  path: string;
  lines: [number, string][];
}

interface Search {
  words: string[];
  folder: string;
  exact: boolean;
  max: number;
}

function wordsOf(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > QUERY_MAX) throw new MemoryRefusal(`Error: search needs a query of 1 to ${String(QUERY_MAX)} characters.`);
  const words = [...raw.matchAll(WORD_RE)].map((match) => (match[1] ?? match[2] ?? '').trim().toLowerCase()).filter((word) => word !== '');
  if (words.length === 0) throw new MemoryRefusal('Error: search needs at least one word in its query.');
  return [...new Set(words)].slice(0, WORDS_MAX);
}

function maxOf(raw: unknown): number {
  if (raw === undefined || raw === null) return MEMORY_SEARCH_DEFAULT;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) throw new MemoryRefusal('Error: max_results must be a whole number from 1.');
  return Math.min(raw, MEMORY_SEARCH_MAX);
}

function searchOf(args: Record<string, unknown>): Search {
  const target = args.path === undefined || args.path === null ? null : targetOf(args.path);
  return { words: wordsOf(args.query), folder: target?.path ?? '', exact: target?.kind === 'note', max: maxOf(args.max_results) };
}

function frontMatter(lines: readonly string[]): number[] {
  if (lines[0] !== '---') return [];
  const end = lines.indexOf('---', 1);
  const fields: number[] = [];
  for (let at = 1; at < (end === -1 ? 0 : end); at += 1) if (FIELD_RE.test(lines[at] ?? '')) fields.push(at);
  return fields;
}

const holdsAll = (text: string, words: readonly string[]): boolean => words.every((word) => text.includes(word));

function tierOf(path: string, fields: string, words: readonly string[]): number {
  if (holdsAll(fields, words)) return 0;
  return holdsAll(`${path}\n${fields}`, words) ? 1 : 2;
}

function hitOf(note: CachedNote, words: readonly string[]): Hit | null {
  const lower = note.text.toLowerCase();
  const path = note.path.toLowerCase();
  if (!words.every((word) => lower.includes(word) || path.includes(word))) return null;
  const lines = linesOf(note.text);
  const fields = frontMatter(lines);
  const fieldText = fields.map((at) => lines[at] ?? '').join('\n').toLowerCase();
  const matching = lines.flatMap((line, at) => (!fields.includes(at) && words.some((word) => line.toLowerCase().includes(word)) ? [at] : []));
  const picked = [...fields.filter((at) => words.some((word) => (lines[at] ?? '').toLowerCase().includes(word))), ...matching].slice(0, LINES_PER_NOTE);
  const shown = picked.length > 0 ? picked : [fields[0] ?? 0];
  return { tier: tierOf(path, fieldText, words), path: note.path, lines: shown.map((at) => [at + 1, lines[at] ?? '']) };
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const lineOf = (path: string, at: number, text: string): string => cut(`${shownPath(path)}:${String(at)}: ${neutral(text.trim())}`, LINE_MAX);

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function scan(notes: readonly CachedNote[], words: readonly string[], deadline: number): Promise<{ hits: Hit[]; stopped: boolean }> {
  const hits: Hit[] = [];
  for (const [at, note] of notes.entries()) {
    if (at % YIELD_EVERY === YIELD_EVERY - 1) await pause();
    if (Date.now() > deadline) return { hits, stopped: true };
    const hit = hitOf(note, words);
    if (hit !== null) hits.push(hit);
  }
  return { hits, stopped: false };
}

function answerOf(search: Search, hits: Hit[], stopped: boolean): string {
  const where = shownPath(search.folder);
  if (hits.length === 0) return stopped ? `No note in ${where} matched within 2 seconds: narrow the search with path or more words.` : `No note in ${where} matches this search.`;
  hits.sort((a, b) => a.tier - b.tier || byCode(a.path, b.path));
  const out: string[] = [];
  let notes = 0;
  for (const hit of hits) {
    if (out.length >= search.max) break;
    notes += 1;
    for (const [at, text] of hit.lines.slice(0, search.max - out.length)) out.push(lineOf(hit.path, at, text));
  }
  if (notes < hits.length) out.push(`[${String(hits.length - notes)} more notes match: narrow the query, or search one folder with path.]`);
  if (stopped) out.push('[The search stopped after 2 seconds and may have missed notes: narrow it with path or more words.]');
  return out.join('\n');
}

export async function searchMemory(scope: MemoryScope, args: Record<string, unknown>): Promise<string> {
  const search = searchOf(args);
  const held = await scope.memory.cache.notes(scope.owner, scope.agent);
  const notes = [...held.notes.values()]
    .filter((note) => !isShared(note.path) && (search.exact ? note.path === search.folder : inFolder(note.path, search.folder)))
    .sort((a, b) => byCode(a.path, b.path));
  return scope.memory.oneAtATime(scope.owner, scope.agent, async () => {
    const { hits, stopped } = await scan(notes, search.words, Date.now() + SEARCH_MS);
    return answerOf(search, hits, stopped);
  });
}
