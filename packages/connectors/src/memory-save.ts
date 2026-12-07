import { newId } from '@metro-labs/core/ids';
import { isMemoryPath, MEMORY_PATH_HELP } from '@metro-labs/core/memory-path';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from './db/database.js';
import { insertNote, insertVersion, liveLoad, lockMemory, memoryAgent, memorySetUp, noteAt, noteOf, pruneHistory, spaceColumns, spaceIdOf, updateNote, versionOf, type MemorySpace, type NoteChange, type NoteRow } from './db/memory.js';
import { ensureOwnCollection, storeOf } from './db/memory-stores.js';
import { limitsOf, noNote, noStore, notMoved, sealKey, sizeWords, stale, type Actor, type MemoryDeps, type MemoryLimits } from './memory-model.js';
import { memoryKeys, openContent, openPath, pathHash, sealContent, sealPath, sha256Of, type MemoryKeys, type NoteRef } from './memory-seal.js';

export interface Writing {
  tx: Database;
  keys: MemoryKeys;
  owner: string;
  space: MemorySpace;
  actor: Actor;
  now: number;
  limits: MemoryLimits;
}

export interface Note {
  id: string;
  path: string;
  revision: number;
  size: number;
  deleted: boolean;
  sha256: string | null;
  updatedAt: number;
  updatedBy: string | null;
  updatedKind: NoteRow['updatedKind'];
}

export type Expect = { revision: number } | 'new';

const ref = (w: Pick<Writing, 'owner' | 'space'>, note: string): NoteRef => ({ owner: w.owner, space: w.space.id, note });

export function decodeNote(keys: MemoryKeys, row: NoteRow): Note {
  return {
    id: row.id,
    path: openPath(keys, { owner: row.owner, space: spaceIdOf(row), note: row.id }, row.path),
    revision: row.revision,
    size: row.size,
    deleted: row.deleted,
    sha256: row.sha256,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    updatedKind: row.updatedKind,
  };
}

export function checkedPath(raw: unknown): string {
  if (typeof raw !== 'string' || !isMemoryPath(raw)) throw new ApiError(MEMORY_PATH_HELP, 400);
  return raw;
}

const hashOf = (w: Pick<Writing, 'keys' | 'owner' | 'space'>, path: string): string => pathHash(w.keys, w.owner, w.space.id, path);

export async function noteAtPath(w: Writing, path: string): Promise<Note | null> {
  const row = await noteAt(w.tx, w.owner, w.space, hashOf(w, path));
  return row === null ? null : decodeNote(w.keys, row);
}

export async function noteById(w: Writing, id: string): Promise<Note> {
  const row = await noteOf(w.tx, w.owner, w.space, id);
  if (row === null) throw noNote();
  return decodeNote(w.keys, row);
}

export async function liveNoteAt(w: Writing, path: string): Promise<Note> {
  const note = await noteAtPath(w, path);
  if (note === null || note.deleted) throw noNote();
  return note;
}

export async function currentBytes(w: Writing, note: Note): Promise<Buffer> {
  const version = await versionOf(w.tx, note.id, note.revision);
  if (version?.content === null || version?.content === undefined) throw noNote();
  return openContent(w.keys, ref(w, note.id), note.revision, version.content);
}

const changeOf = (w: Writing, revision: number, bytes: Buffer | null): NoteChange => ({
  revision,
  size: bytes?.byteLength ?? 0,
  deleted: bytes === null,
  updatedAt: w.now,
  updatedBy: w.actor.by,
  updatedKind: w.actor.kind,
});

async function addVersion(w: Writing, note: string, revision: number, bytes: Buffer | null): Promise<void> {
  await insertVersion(w.tx, {
    note,
    revision,
    content: bytes === null ? null : sealContent(w.keys, ref(w, note), revision, bytes),
    size: bytes?.byteLength ?? 0,
    sha256: bytes === null ? null : sha256Of(bytes),
    deleted: bytes === null,
    createdAt: w.now,
    createdBy: w.actor.by,
    kind: w.actor.kind,
    origin: w.actor.origin,
    token: w.actor.token,
    thread: w.actor.thread,
    agent: w.actor.agent,
  });
}

const WHO: Record<MemorySpace['kind'], { keeps: string; notes: string }> = {
  agent: { keeps: 'An agent keeps', notes: 'The notes of this agent' },
  store: { keeps: 'A collection keeps', notes: 'The notes of this collection' },
};

async function checkFits(w: Writing, before: Note | null, size: number): Promise<void> {
  if (size > w.limits.noteBytes) throw new ApiError(`A note holds ${sizeWords(w.limits.noteBytes)} at most.`, 413);
  const load = await liveLoad(w.tx, w.owner, w.space);
  const live = before !== null && !before.deleted;
  const who = WHO[w.space.kind];
  if (!live && load.notes + 1 > w.limits.agentNotes) throw new ApiError(`${who.keeps} ${String(w.limits.agentNotes)} notes at most. Delete notes it no longer needs.`, 413);
  const bytes = load.bytes - (live ? before.size : 0) + size;
  if (bytes > w.limits.agentBytes) throw new ApiError(`${who.notes} would take more than ${sizeWords(w.limits.agentBytes)}. Delete or shorten notes it no longer needs.`, 413);
}

function checkExpect(note: Note | null, expect: Expect): void {
  if (expect === 'new') {
    if (note !== null && !note.deleted) throw new ApiError('A note already has this path. Read it and change it instead.', 409);
    return;
  }
  if (note === null) throw noNote();
  if (note.revision !== expect.revision) throw stale();
}

export async function saveText(w: Writing, note: Note | null, path: string, bytes: Buffer): Promise<string> {
  if (note !== null && !note.deleted && note.sha256 === sha256Of(bytes)) return note.id;
  await checkFits(w, note, bytes.byteLength);
  if (note === null) {
    const id = newId();
    await insertNote(w.tx, { id, owner: w.owner, ...spaceColumns(w.space), pathHash: hashOf(w, path), path: sealPath(w.keys, ref(w, id), path) }, changeOf(w, 1, bytes));
    await addVersion(w, id, 1, bytes);
    return id;
  }
  const revision = note.revision + 1;
  await addVersion(w, note.id, revision, bytes);
  await updateNote(w.tx, note.id, changeOf(w, revision, bytes));
  return note.id;
}

export async function putNote(w: Writing, path: string, bytes: Buffer, expect: Expect): Promise<string> {
  const note = await noteAtPath(w, path);
  checkExpect(note, expect);
  return saveText(w, note, path, bytes);
}

export async function deleteNote(w: Writing, note: Note, expect: number | null): Promise<string> {
  if (note.deleted) throw noNote();
  if (expect !== null && note.revision !== expect) throw stale();
  const revision = note.revision + 1;
  await addVersion(w, note.id, revision, null);
  await updateNote(w.tx, note.id, changeOf(w, revision, null));
  return note.id;
}

export async function moveNote(w: Writing, note: Note, to: string, expect: number | null): Promise<string> {
  if (note.deleted) throw noNote();
  if (expect !== null && note.revision !== expect) throw stale();
  if (to === note.path) return note.id;
  const target = await noteAtPath(w, to);
  if (target !== null && !target.deleted) throw new ApiError('Another note already has that path.', 409);
  const bytes = await currentBytes(w, note);
  if (target === null) {
    const revision = note.revision + 1;
    await addVersion(w, note.id, revision, bytes);
    await updateNote(w.tx, note.id, { ...changeOf(w, revision, bytes), pathHash: hashOf(w, to), path: sealPath(w.keys, ref(w, note.id), to) });
    return note.id;
  }
  await addVersion(w, target.id, target.revision + 1, bytes);
  await updateNote(w.tx, target.id, changeOf(w, target.revision + 1, bytes));
  await deleteNote(w, note, null);
  return target.id;
}

export async function restoreNote(w: Writing, note: Note, revision: number): Promise<string> {
  const version = await versionOf(w.tx, note.id, revision);
  if (version === null) throw new ApiError('no such version', 404);
  if (version.content === null) throw new ApiError('That version is a deletion. Pick a version with text.', 400);
  return saveText(w, note, note.path, openContent(w.keys, ref(w, note.id), revision, version.content));
}

async function checkSpace(tx: Database, owner: string, space: MemorySpace, now: number): Promise<void> {
  if (space.kind === 'store' && (await storeOf(tx, owner, space.id)) === null) throw noStore();
  if (space.kind === 'store' && (await memoryAgent(tx, owner, space.id)) === null) return;
  if (!(await memorySetUp(tx, owner, space.id))) throw notMoved();
  await ensureOwnCollection(tx, owner, space.id, now);
}

export async function writing<T>(deps: MemoryDeps, owner: string, space: MemorySpace, actor: Actor, run: (w: Writing) => Promise<T>): Promise<T> {
  const keys = memoryKeys(sealKey(deps));
  const now = deps.now();
  const limits = limitsOf(deps);
  return deps.db().transaction(async (tx) => {
    await lockMemory(tx, space);
    await checkSpace(tx, owner, space, now);
    const result = await run({ tx, keys, owner, space, actor, now, limits });
    await pruneHistory(tx, space, { bytes: limits.historyBytes, versions: limits.historyVersions });
    return result;
  });
}
