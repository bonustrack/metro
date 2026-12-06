import { newId } from '@metro-labs/core/ids';
import { isMemoryPath, MEMORY_PATH_HELP } from '@metro-labs/core/memory-path';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from './db/database.js';
import { insertNote, insertVersion, liveLoad, lockMemory, memorySetUp, noteAt, noteOf, pruneHistory, updateNote, versionOf, type NoteChange, type NoteRow } from './db/memory.js';
import { limitsOf, noNote, notMoved, sealKey, sizeWords, stale, type Actor, type MemoryDeps, type MemoryLimits } from './memory-model.js';
import { memoryKeys, openContent, openPath, pathHash, sealContent, sealPath, sha256Of, type MemoryKeys, type NoteRef } from './memory-seal.js';

export interface Writing {
  tx: Database;
  keys: MemoryKeys;
  owner: string;
  agent: string;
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

const ref = (w: Pick<Writing, 'owner' | 'agent'>, note: string): NoteRef => ({ owner: w.owner, agent: w.agent, note });

export function decodeNote(keys: MemoryKeys, row: NoteRow): Note {
  return {
    id: row.id,
    path: openPath(keys, { owner: row.owner, agent: row.agent, note: row.id }, row.path),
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

export async function noteAtPath(w: Writing, path: string): Promise<Note | null> {
  const row = await noteAt(w.tx, w.owner, w.agent, pathHash(w.keys, w.owner, w.agent, path));
  return row === null ? null : decodeNote(w.keys, row);
}

export async function noteById(w: Writing, id: string): Promise<Note> {
  const row = await noteOf(w.tx, w.owner, w.agent, id);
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
  });
}

async function checkFits(w: Writing, before: Note | null, size: number): Promise<void> {
  if (size > w.limits.noteBytes) throw new ApiError(`A note holds ${sizeWords(w.limits.noteBytes)} at most.`, 413);
  const load = await liveLoad(w.tx, w.owner, w.agent);
  const live = before !== null && !before.deleted;
  if (!live && load.notes + 1 > w.limits.agentNotes) throw new ApiError(`An agent keeps ${String(w.limits.agentNotes)} notes at most. Delete notes it no longer needs.`, 413);
  const bytes = load.bytes - (live ? before.size : 0) + size;
  if (bytes > w.limits.agentBytes) throw new ApiError(`The notes of this agent would take more than ${sizeWords(w.limits.agentBytes)}. Delete or shorten notes it no longer needs.`, 413);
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
    await insertNote(w.tx, { id, owner: w.owner, agent: w.agent, pathHash: pathHash(w.keys, w.owner, w.agent, path), path: sealPath(w.keys, ref(w, id), path) }, changeOf(w, 1, bytes));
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
    await updateNote(w.tx, note.id, { ...changeOf(w, revision, bytes), pathHash: pathHash(w.keys, w.owner, w.agent, to), path: sealPath(w.keys, ref(w, note.id), to) });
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

export async function writing<T>(deps: MemoryDeps, owner: string, agent: string, actor: Actor, run: (w: Writing) => Promise<T>): Promise<T> {
  const keys = memoryKeys(sealKey(deps));
  const now = deps.now();
  const limits = limitsOf(deps);
  return deps.db().transaction(async (tx) => {
    await lockMemory(tx, agent);
    if (!(await memorySetUp(tx, owner, agent))) throw notMoved();
    const result = await run({ tx, keys, owner, agent, actor, now, limits });
    await pruneHistory(tx, agent, { bytes: limits.historyBytes, versions: limits.historyVersions });
    return result;
  });
}
