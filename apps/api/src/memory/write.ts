import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { stale, type Actor, type MemoryDeps } from '@metro-labs/connectors/memory-model';
import { checkedPath, deleteNote, moveNote, noteById, putNote, restoreNote, saveText, writing, type Note, type Writing } from '@metro-labs/connectors/memory-save';
import { admin, noteId, revisionField, textField, type Caller, type Place } from './model.js';
import { noteView, type NoteView } from './read.js';

const fieldOf = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

const personOf = (caller: Caller): Actor => ({ kind: 'person', by: caller.session.userId, agent: null, origin: null, token: null, thread: null });

const optionalRevision = (value: unknown): number | null => (value === undefined || value === null ? null : revisionField(value));

type Change = (w: Writing, note: Note) => Promise<string>;

async function changeNote(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string, change: Change): Promise<{ note: NoteView }> {
  admin(caller, place.kind);
  const space = await place.find(deps.db());
  const id = noteId(rawNote);
  const note = await writing(deps, caller.owner, space, personOf(caller), async (w) => noteById(w, await change(w, await noteById(w, id))));
  return { note: noteView(note) };
}

export async function createNote(deps: MemoryDeps, caller: Caller, place: Place, body: unknown): Promise<{ note: NoteView }> {
  admin(caller, place.kind);
  const space = await place.find(deps.db());
  const path = checkedPath(fieldOf(body, 'path'));
  const bytes = Buffer.from(textField(fieldOf(body, 'text')), 'utf8');
  const note = await writing(deps, caller.owner, space, personOf(caller), async (w) => noteById(w, await putNote(w, path, bytes, 'new')));
  log.info({ owner: caller.owner, [space.kind]: space.id, note: note.id, by: caller.session.userId }, 'memory: a person added a note');
  return { note: noteView(note) };
}

export function editNote(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string, body: unknown): Promise<{ note: NoteView }> {
  const bytes = Buffer.from(textField(fieldOf(body, 'text')), 'utf8');
  const expected = revisionField(fieldOf(body, 'revision'));
  return changeNote(deps, caller, place, rawNote, async (w, note) => {
    if (note.revision !== expected) throw stale();
    return saveText(w, note, note.path, bytes);
  });
}

export function removeNote(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string, body: unknown): Promise<{ note: NoteView }> {
  const expected = revisionField(fieldOf(body, 'revision'));
  return changeNote(deps, caller, place, rawNote, (w, note) => deleteNote(w, note, expected));
}

export function restoreVersion(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string, body: unknown): Promise<{ note: NoteView }> {
  const revision = revisionField(fieldOf(body, 'revision'));
  return changeNote(deps, caller, place, rawNote, (w, note) => restoreNote(w, note, revision));
}

export function relocateNote(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string, body: unknown): Promise<{ note: NoteView }> {
  const to = checkedPath(fieldOf(body, 'path'));
  const expected = optionalRevision(fieldOf(body, 'revision'));
  return changeNote(deps, caller, place, rawNote, (w, note) => moveNote(w, note, to, expected));
}
