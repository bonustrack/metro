import { MEMORY_INDEX } from '@metro-labs/core/memory-path';
import { sizeWords, type Actor } from '@metro-labs/connectors/memory-model';
import { currentBytes, deleteNote, moveNote, noteAtPath, noteById, saveText, writing, type Note, type Writing } from '@metro-labs/connectors/memory-save';
import { MEMORY_ROOT, MemoryRefusal, targetOf, type MemoryNotePath, type MemoryTarget } from './memory-paths.js';
import { CREDENTIAL_REFUSAL, cut, linesOf, looksLikeCredential, neutral, numbered } from './memory-text.js';
import { notesIn, type MemoryScope } from './memory-view.js';

export interface WriteScope extends MemoryScope {
  actor: Actor;
}

type Args = Record<string, unknown>;

const NOTE_WARN_BYTES = 100_000;
const INDEX_LINES_MAX = 200;
const INDEX_CHARS_MAX = 25_000;
const SNIPPET_LINES = 4;
const ECHO_MAX = 200;

const noSuchPath = (shown: string): MemoryRefusal => new MemoryRefusal(`Error: The path ${shown} does not exist`);

const changedSince = (shown: string, revision: number): MemoryRefusal => new MemoryRefusal(`Error: ${shown} changed since revision ${String(revision)}: view it again, then make your change again.`);

function textArg(args: Args, field: string, fallback?: string): string {
  const value = args[field] ?? fallback;
  if (typeof value !== 'string') throw new MemoryRefusal(`Error: ${field} is missing: it must be text.`);
  return value;
}

function revisionArg(args: Args): number | null {
  const value = args.revision;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new MemoryRefusal('Error: revision must be the revision number view answered.');
  return value;
}

function screened(...texts: string[]): void {
  if (texts.some(looksLikeCredential)) throw new MemoryRefusal(CREDENTIAL_REFUSAL);
}

function notePath(target: MemoryTarget, missing: (shown: string) => MemoryRefusal): MemoryNotePath {
  if (target.kind === 'folder') throw missing(target.shown);
  return target;
}

const doesNotExist = (shown: string): MemoryRefusal => new MemoryRefusal(`Error: The path ${shown} does not exist. Please provide a valid path.`);

function checked(note: Note | null, shown: string, revision: number | null, missing: (shown: string) => MemoryRefusal): Note {
  if (note === null || note.deleted) throw missing(shown);
  if (revision !== null && note.revision !== revision) throw changedSince(shown, revision);
  return note;
}

const write = <T>(scope: WriteScope, run: (w: Writing) => Promise<T>): Promise<T> => writing(scope.memory.writes, scope.owner, scope.agent, scope.actor, run);

function warnings(path: string, text: string): string[] {
  const out: string[] = [];
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > NOTE_WARN_BYTES) out.push(`This note is now ${sizeWords(bytes)}, over 100 kB: split it into smaller notes, one subject each.`);
  const lines = linesOf(text).length;
  if (path === MEMORY_INDEX && (lines > INDEX_LINES_MAX || text.length > INDEX_CHARS_MAX)) out.push(`MEMORY.md is now ${String(lines)} lines and ${String(text.length)} characters: a session start shows only its first 200 lines and 25,000 characters, so keep it to one short line per note.`);
  return out;
}

const withWarnings = (head: string, path: string, text: string): string => [head, ...warnings(path, text)].join('\n');

const notAFolder = (shown: string): MemoryRefusal => new MemoryRefusal(`Error: ${shown} is a folder. A note path ends with a file name ending in .md, like ${MEMORY_ROOT}/knowledge/facts/topic.md.`);

export async function createNote(scope: WriteScope, args: Args): Promise<string> {
  const target = notePath(targetOf(args.path), notAFolder);
  const text = textArg(args, 'file_text');
  screened(text, target.path);
  const revision = revisionArg(args);
  const bytes = Buffer.from(text, 'utf8');
  const { note, replaced } = await write(scope, async (w) => {
    const held = await noteAtPath(w, target.path);
    const live = held !== null && !held.deleted;
    if (revision === null && live) throw new MemoryRefusal(`Error: File ${target.shown} already exists. View it, then call create again with its revision to replace it, or change part of it with str_replace.`);
    if (revision !== null) checked(held, target.shown, revision, (shown) => new MemoryRefusal(`Error: The path ${shown} does not exist. Call create without revision to make a new note.`));
    return { note: await noteById(w, await saveText(w, held, target.path, bytes)), replaced: live };
  });
  const head = replaced ? `File ${target.shown} replaced successfully (revision ${String(note.revision)})` : `File created successfully at: ${target.shown} (revision ${String(note.revision)})`;
  return withWarnings(head, target.path, text);
}

function occurrences(text: string, old: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(old); at !== -1; at = text.indexOf(old, at + old.length)) found.push(at);
  return found;
}

const lineAt = (text: string, index: number): number => text.slice(0, index).split('\n').length;

function snippet(text: string, from: number, count: number): string[] {
  const lines = linesOf(text);
  const first = Math.max(1, from - SNIPPET_LINES);
  const last = Math.min(lines.length, from + Math.max(count, 1) - 1 + SNIPPET_LINES);
  const out: string[] = [];
  for (let at = first; at <= last; at += 1) out.push(numbered(lines[at - 1] ?? '', at));
  return out;
}

function replacedText(text: string, old: string, next: string, shown: string): { text: string; from: number } {
  const found = occurrences(text, old);
  const echo = neutral(cut(old, ECHO_MAX));
  if (found.length === 0) throw new MemoryRefusal(`No replacement was performed, old_str \`${echo}\` did not appear verbatim in ${shown}.`);
  if (found.length > 1) throw new MemoryRefusal(`No replacement was performed. Multiple occurrences of old_str \`${echo}\` in lines: ${found.map((at) => String(lineAt(text, at))).join(', ')}. Please ensure it is unique`);
  const at = found[0] ?? 0;
  return { text: `${text.slice(0, at)}${next}${text.slice(at + old.length)}`, from: lineAt(text, at) };
}

export async function replaceInNote(scope: WriteScope, args: Args): Promise<string> {
  const target = notePath(targetOf(args.path), doesNotExist);
  const old = textArg(args, 'old_str');
  if (old === '') throw new MemoryRefusal('Error: old_str must not be empty.');
  const next = textArg(args, 'new_str', '');
  screened(next);
  const revision = revisionArg(args);
  const done = await write(scope, async (w) => {
    const note = checked(await noteAtPath(w, target.path), target.shown, revision, doesNotExist);
    const changed = replacedText((await currentBytes(w, note)).toString('utf8'), old, next, target.shown);
    return { ...changed, note: await noteById(w, await saveText(w, note, note.path, Buffer.from(changed.text, 'utf8'))) };
  });
  const head = `The memory file has been edited (revision ${String(done.note.revision)}). A snippet of ${target.shown} with line numbers:`;
  return withWarnings([head, ...snippet(done.text, done.from, linesOf(next).length)].join('\n'), target.path, done.text);
}

function lineArg(args: Args): number {
  const value = args.insert_line;
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new MemoryRefusal('Error: insert needs insert_line, the line to insert after (0 is the top).');
  return value;
}

function inserted(text: string, line: number, added: string): string {
  const lines = linesOf(text);
  if (line < 0 || line > lines.length) throw new MemoryRefusal(`Error: Invalid \`insert_line\` parameter: ${String(line)}. It should be within the range of lines of the file: [0, ${String(lines.length)}]`);
  const joined = [...lines.slice(0, line), ...linesOf(added), ...lines.slice(line)].join('\n');
  return text === '' || text.endsWith('\n') ? `${joined}\n` : joined;
}

export async function insertInNote(scope: WriteScope, args: Args): Promise<string> {
  const target = notePath(targetOf(args.path), noSuchPath);
  const line = lineArg(args);
  const added = textArg(args, 'insert_text');
  screened(added);
  const revision = revisionArg(args);
  const done = await write(scope, async (w) => {
    const note = checked(await noteAtPath(w, target.path), target.shown, revision, noSuchPath);
    const text = inserted((await currentBytes(w, note)).toString('utf8'), line, added);
    return { text, note: await noteById(w, await saveText(w, note, note.path, Buffer.from(text, 'utf8'))) };
  });
  return withWarnings(`The file ${target.shown} has been edited (revision ${String(done.note.revision)}).`, target.path, done.text);
}

async function folderRefusal(scope: MemoryScope, target: MemoryTarget, verb: string): Promise<MemoryRefusal> {
  if (target.path === '') return new MemoryRefusal(`Error: ${MEMORY_ROOT} itself cannot be ${verb}d.`);
  const count = (await notesIn(scope, target.path)).length;
  if (count === 0) return noSuchPath(target.shown);
  return new MemoryRefusal(`Error: ${target.shown} is a folder with ${String(count)} ${count === 1 ? 'note' : 'notes'}. ${verb === 'delete' ? 'Delete' : 'Rename'} its notes one at a time.`);
}

export async function deleteOne(scope: WriteScope, args: Args): Promise<string> {
  const target = targetOf(args.path);
  if (target.kind === 'folder') throw await folderRefusal(scope, target, 'delete');
  const revision = revisionArg(args);
  await write(scope, async (w) => deleteNote(w, checked(await noteAtPath(w, target.path), target.shown, revision, noSuchPath), null));
  return `Successfully deleted ${target.shown}`;
}

export async function renameOne(scope: WriteScope, args: Args): Promise<string> {
  const from = targetOf(args.old_path, 'old_path');
  if (from.kind === 'folder') throw await folderRefusal(scope, from, 'rename');
  const to = notePath(targetOf(args.new_path, 'new_path'), notAFolder);
  screened(to.path);
  const revision = revisionArg(args);
  await write(scope, async (w) => {
    const note = checked(await noteAtPath(w, from.path), from.shown, revision, noSuchPath);
    const target = to.path === from.path ? null : await noteAtPath(w, to.path);
    if (target !== null && !target.deleted) throw new MemoryRefusal(`Error: The destination ${to.shown} already exists`);
    return moveNote(w, note, to.path, null);
  });
  return `Successfully renamed ${from.shown} to ${to.shown}`;
}
