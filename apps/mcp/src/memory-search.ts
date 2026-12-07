import { MEMORY_SEARCH_DEFAULT, MEMORY_SEARCH_MAX } from '@metro-labs/http/mcp-server-tools';
import type { CachedNote } from './memory-cache.js';
import { inCollections, inFolder, MemoryRefusal, shownIn } from './memory-paths.js';
import { cut, linesOf, neutral } from './memory-text.js';
import { byCode, type MemoryScope } from './memory-view.js';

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
  shown: string;
  lines: [number, string][];
}

export interface SearchSource {
  scope: MemoryScope;
  folder: string;
  exact: boolean;
}

export interface SearchQuery {
  words: string[];
  max: number;
  where: string;
}

interface Found {
  note: CachedNote;
  shown: string;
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

export const searchQueryOf = (args: Record<string, unknown>, where: string): SearchQuery => ({ words: wordsOf(args.query), max: maxOf(args.max_results), where });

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

function hitOf({ note, shown }: Found, words: readonly string[]): Hit | null {
  const lower = note.text.toLowerCase();
  const path = note.path.toLowerCase();
  if (!words.every((word) => lower.includes(word) || path.includes(word))) return null;
  const lines = linesOf(note.text);
  const fields = frontMatter(lines);
  const fieldText = fields.map((at) => lines[at] ?? '').join('\n').toLowerCase();
  const matching = lines.flatMap((line, at) => (!fields.includes(at) && words.some((word) => line.toLowerCase().includes(word)) ? [at] : []));
  const picked = [...fields.filter((at) => words.some((word) => (lines[at] ?? '').toLowerCase().includes(word))), ...matching].slice(0, LINES_PER_NOTE);
  const kept = picked.length > 0 ? picked : [fields[0] ?? 0];
  return { tier: tierOf(path, fieldText, words), shown, lines: kept.map((at) => [at + 1, lines[at] ?? '']) };
}

const lineOf = (shown: string, at: number, text: string): string => cut(`${shown}:${String(at)}: ${neutral(text.trim())}`, LINE_MAX);

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function scan(notes: readonly Found[], words: readonly string[], deadline: number): Promise<{ hits: Hit[]; stopped: boolean }> {
  const hits: Hit[] = [];
  for (const [at, found] of notes.entries()) {
    if (at % YIELD_EVERY === YIELD_EVERY - 1) await pause();
    if (Date.now() > deadline) return { hits, stopped: true };
    const hit = hitOf(found, words);
    if (hit !== null) hits.push(hit);
  }
  return { hits, stopped: false };
}

function answerOf(query: SearchQuery, hits: Hit[], stopped: boolean): string {
  if (hits.length === 0) return stopped ? `No note in ${query.where} matched within 2 seconds: narrow the search with path or more words.` : `No note in ${query.where} matches this search.`;
  hits.sort((a, b) => a.tier - b.tier || byCode(a.shown, b.shown));
  const out: string[] = [];
  let notes = 0;
  for (const hit of hits) {
    if (out.length >= query.max) break;
    notes += 1;
    for (const [at, text] of hit.lines.slice(0, query.max - out.length)) out.push(lineOf(hit.shown, at, text));
  }
  if (notes < hits.length) out.push(`[${String(hits.length - notes)} more notes match: narrow the query, or search one folder with path.]`);
  if (stopped) out.push('[The search stopped after 2 seconds and may have missed notes: narrow it with path or more words.]');
  return out.join('\n');
}

async function notesOf(source: SearchSource): Promise<Found[]> {
  const { scope } = source;
  const held = await scope.memory.cache.notes(scope.owner, scope.space);
  return [...held.notes.values()]
    .filter((note) => !(scope.space.kind === 'agent' && inCollections(note.path)) && (source.exact ? note.path === source.folder : inFolder(note.path, source.folder)))
    .map((note) => ({ note, shown: shownIn(scope.root, note.path) }));
}

export async function searchMemory(sources: readonly SearchSource[], query: SearchQuery, oneAtATime: <T>(work: () => Promise<T>) => Promise<T>): Promise<string> {
  const notes = (await Promise.all(sources.map(notesOf))).flat().sort((a, b) => byCode(a.shown, b.shown));
  return oneAtATime(async () => {
    const { hits, stopped } = await scan(notes, query.words, Date.now() + SEARCH_MS);
    return answerOf(query, hits, stopped);
  });
}
