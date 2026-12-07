import { isRecord } from '@metro-labs/core/is-record';
import { memorySetHash } from '@metro-labs/core/memory-set';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from '@metro-labs/connectors/db/database';
import { agentSpace, currentContents, memorySetUp, noteOf, notesOf, type NoteRow } from '@metro-labs/connectors/db/memory';
import { limitsOf, noNote, sealKey, type MemoryDeps } from '@metro-labs/connectors/memory-model';
import { decodeNote, type Note } from '@metro-labs/connectors/memory-save';
import { memoryKeys, openContent, type MemoryKeys } from '@metro-labs/connectors/memory-seal';

export interface SyncNote {
  id: string;
  path: string;
  revision: number;
  deleted: boolean;
  size: number;
  sha256: string | null;
  text: string | null;
}

export interface SyncAnswer {
  moved: boolean;
  set: string;
  seq: number;
  more: boolean;
  notes: SyncNote[];
}

interface Scope {
  db: Database;
  keys: MemoryKeys;
  owner: string;
  agent: string;
}

const SEQ_MAX = Number.MAX_SAFE_INTEGER;

export function haveOf(body: unknown): number {
  const have = isRecord(body) ? body.have : undefined;
  if (have === undefined || have === null) return 0;
  if (typeof have !== 'number' || !Number.isInteger(have) || have < 0 || have > SEQ_MAX) throw new ApiError('have must be the seq of the last change the box holds, or 0.', 400);
  return have;
}

function textOf(scope: Scope, note: Note, sealed: string | null | undefined): string | null {
  if (note.deleted || sealed === null || sealed === undefined) return null;
  return openContent(scope.keys, { owner: scope.owner, space: scope.agent, note: note.id }, note.revision, sealed).toString('utf8');
}

const syncNote = (note: Note, text: string | null): SyncNote => ({ id: note.id, path: note.path, revision: note.revision, deleted: note.deleted, size: note.size, sha256: note.sha256, text });

function page(rows: readonly { note: Note; seq: number }[], budget: number): { note: Note; seq: number }[] {
  const picked: { note: Note; seq: number }[] = [];
  let bytes = 0;
  for (const row of rows) {
    if (picked.length > 0 && bytes + row.note.size > budget) break;
    picked.push(row);
    bytes += row.note.size;
  }
  return picked;
}

export async function syncedNote(scope: Scope, id: string): Promise<SyncNote> {
  const row = await noteOf(scope.db, scope.owner, agentSpace(scope.agent), id);
  if (row === null) throw noNote();
  const note = decodeNote(scope.keys, row);
  const contents = await currentContents(scope.db, scope.owner, scope.agent, [id]);
  return syncNote(note, textOf(scope, note, contents.get(id)));
}

const changed = (row: NoteRow, have: number): boolean => (have === 0 ? !row.deleted : row.seq > have);

export async function syncMemory(deps: MemoryDeps, owner: string, agent: string, body: unknown): Promise<SyncAnswer> {
  const have = haveOf(body);
  const scope: Scope = { db: deps.db(), keys: memoryKeys(sealKey(deps)), owner, agent };
  const moved = await memorySetUp(scope.db, owner, agent);
  const rows = (await notesOf(scope.db, owner, agentSpace(agent))).map((row) => ({ row, note: decodeNote(scope.keys, row) }));
  const set = memorySetHash(rows.flatMap(({ note }) => (note.deleted || note.sha256 === null ? [] : [{ path: note.path, sha256: note.sha256 }])));
  const changes = rows.filter(({ row }) => changed(row, have)).map(({ row, note }) => ({ note, seq: row.seq }));
  const picked = page(changes, limitsOf(deps).syncBytes);
  const contents = await currentContents(scope.db, owner, agent, picked.map(({ note }) => note.id));
  const notes = picked.map(({ note }) => syncNote(note, textOf(scope, note, contents.get(note.id))));
  return { moved, set, seq: picked.at(-1)?.seq ?? have, more: picked.length < changes.length, notes };
}
