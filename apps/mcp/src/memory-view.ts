import { heldNoteAt, type MemorySpace } from '@metro-labs/connectors/db/memory';
import { openContent, pathHash } from '@metro-labs/connectors/memory-seal';
import { inCollections, inFolder, MemoryRefusal, type MemoryFolderPath, type MemoryNotePath } from './memory-paths.js';
import type { MemoryService } from './memory-store.js';
import { cut, linesOf, numbered, sizeText } from './memory-text.js';

export const VIEW_MAX = 16_000;
const LINES_MAX = 999_999;
const DEPTH = 2;

export interface MemoryScope {
  memory: MemoryService;
  owner: string;
  agent: string | null;
  user: string | null;
  space: MemorySpace;
  root: string;
}

export function countRead(scope: MemoryScope, note: string): void {
  if (scope.agent !== null) scope.memory.counts.note(scope.owner, scope.agent, note);
  else if (scope.user !== null) scope.memory.counts.personNote(scope.owner, scope.user, note);
}

export interface OpenNote {
  id: string;
  revision: number;
  text: string;
}

export interface ListedEntry {
  entry: string;
  size: number;
  mark?: string;
}

type Range = [number, number] | null;

export const missing = (shown: string): MemoryRefusal => new MemoryRefusal(`The path ${shown} does not exist. Please provide a valid path.`);

export async function openNote(scope: MemoryScope, path: string): Promise<OpenNote | null> {
  const { memory, owner, space } = scope;
  const row = await heldNoteAt(memory.db(), owner, space, pathHash(memory.keys, owner, space.id, path));
  if (row === null || row.deleted || row.content === null) return null;
  return { id: row.id, revision: row.revision, text: openContent(memory.keys, { owner, space: space.id, note: row.id }, row.revision, row.content).toString('utf8') };
}

const isLine = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

const BAD_RANGE = 'Error: view_range must be [first, last]: two line numbers from 1, last at least first, or -1 for the end of the note.';

export function rangeOf(raw: unknown): Range {
  if (raw === undefined || raw === null) return null;
  const pair: unknown[] = Array.isArray(raw) ? raw : [];
  const [first, last] = pair;
  if (pair.length !== 2 || !isLine(first) || !isLine(last)) throw new MemoryRefusal(BAD_RANGE);
  if (first < 1 || (last !== -1 && last < first)) throw new MemoryRefusal(BAD_RANGE);
  return [first, last];
}

const more = (next: number, last: number, total: number): string => `[The note goes on after line ${String(next - 1)} of ${String(total)}: view the rest with view_range [${String(next)}, ${String(last)}].]`;

function shownLines(lines: readonly string[], first: number, last: number): string[] {
  const out: string[] = [];
  let room = VIEW_MAX;
  for (let at = first; at <= last; at += 1) {
    const line = numbered(lines[at - 1] ?? '', at);
    if (line.length > room && out.length > 0) return [...out, more(at, last, lines.length)];
    out.push(cut(line, room));
    room -= line.length + 1;
    if (room <= 0 && at < last) return [...out, more(at + 1, last, lines.length)];
  }
  return out;
}

export function noteText(shown: string, note: OpenNote, range: Range): string {
  const lines = linesOf(note.text);
  if (lines.length > LINES_MAX) throw new MemoryRefusal(`File ${shown} exceeds maximum line limit of 999,999 lines.`);
  const [first, asked] = range ?? [1, -1];
  const last = asked === -1 ? lines.length : Math.min(asked, lines.length);
  if (lines.length > 0 && first > lines.length) throw new MemoryRefusal(`Error: view_range starts at line ${String(first)}, but ${shown} has ${String(lines.length)} lines.`);
  return [`Here's the content of ${shown} (revision ${String(note.revision)}) with line numbers:`, ...shownLines(lines, first, last)].join('\n');
}

export async function viewNote(scope: MemoryScope, target: MemoryNotePath, raw: unknown): Promise<string> {
  const range = rangeOf(raw);
  const note = await openNote(scope, target.path);
  if (note === null) throw missing(target.shown);
  const text = noteText(target.shown, note, range);
  countRead(scope, note.id);
  return text;
}

const hidden = (scope: MemoryScope, path: string): boolean => scope.space.kind === 'agent' && inCollections(path);

export async function notesIn(scope: MemoryScope, folder: string): Promise<{ path: string; size: number }[]> {
  const held = await scope.memory.cache.notes(scope.owner, scope.space);
  return [...held.notes.values()].filter((note) => inFolder(note.path, folder) && !hidden(scope, note.path)).map((note) => ({ path: note.path, size: note.size }));
}

function entriesOf(notes: readonly { path: string; size: number }[], folder: string): Map<string, number> {
  const entries = new Map<string, number>();
  for (const note of notes) {
    const parts = (folder === '' ? note.path : note.path.slice(folder.length + 1)).split('/');
    for (let depth = 1; depth <= Math.min(DEPTH, parts.length); depth += 1) {
      const entry = parts.slice(0, depth).join('/');
      entries.set(entry, (entries.get(entry) ?? 0) + note.size);
    }
  }
  return entries;
}

export const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function listingLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  let room = VIEW_MAX;
  for (const [at, line] of lines.entries()) {
    if (line.length > room) {
      out.push(`[The list goes on for ${String(lines.length - at)} more entries: view a folder above to see its part.]`);
      return out;
    }
    out.push(line);
    room -= line.length + 1;
  }
  return out;
}

export async function viewFolder(scope: MemoryScope, target: MemoryFolderPath, extra: readonly ListedEntry[] = []): Promise<string> {
  const notes = await notesIn(scope, target.path);
  if (notes.length === 0 && target.path !== '') throw missing(target.shown);
  const total = [...notes, ...extra.filter((added) => !added.entry.includes('/'))].reduce((sum, note) => sum + note.size, 0);
  const marks = new Map(extra.map((added) => [added.entry, added.mark ?? '']));
  const entries = entriesOf(notes, target.path);
  for (const added of extra) entries.set(added.entry, added.size);
  const lines = [...entries].sort(([a], [b]) => byCode(a, b)).map(([entry, size]) => `${sizeText(size)}\t${target.shown}/${entry}${marks.get(entry) ?? ''}`);
  const head = `Here're the files and directories up to 2 levels deep in ${target.shown}, excluding hidden items and node_modules:`;
  return [head, ...listingLines([`${sizeText(total)}\t${target.shown}`, ...lines])].join('\n');
}
