import { join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { readJson, writeSecure } from '@metro-labs/core/secure-fs';

export const COPY_FILE = 'memory-copy.json';
export const MOVE_FILE = 'memory-move.json';

export interface CopyNote {
  path: string;
  revision: number;
  sha256: string;
  size: number;
}

export interface CopyState {
  seq: number;
  notes: Map<string, CopyNote>;
}

export interface Refusal {
  path: string;
  size: number;
  reason: string;
}

export interface ImportAnswer {
  imported: number;
  refused: Refusal[];
}

export interface MoveRecord {
  moved: boolean;
  movedAt: number | null;
  project: string | null;
  folder: string | null;
  removable: boolean;
  snapshotAt: number | null;
  answer: ImportAnswer | null;
  refusedAfter: Refusal[];
  cleaned: boolean;
}

export const NOT_MOVED: MoveRecord = { moved: false, movedAt: null, project: null, folder: null, removable: false, snapshotAt: null, answer: null, refusedAfter: [], cleaned: false };

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === 'string';
const textOrNull = (value: unknown): string | null => (text(value) ? value : null);

function copyNoteOf(raw: unknown): [string, CopyNote] | null {
  if (!isRecord(raw) || !text(raw.id) || !text(raw.path) || !whole(raw.revision) || !text(raw.sha256) || !whole(raw.size)) return null;
  return [raw.id, { path: raw.path, revision: raw.revision, sha256: raw.sha256, size: raw.size }];
}

export function readCopyState(agents: string): CopyState {
  const raw = readJson<unknown>(join(agents, COPY_FILE), null, { warn: 'agent-memory: memory-copy.json is unreadable, so the whole copy is read again' });
  if (!isRecord(raw) || raw.version !== 1 || !whole(raw.seq) || !Array.isArray(raw.notes)) return { seq: 0, notes: new Map() };
  const notes = raw.notes.map(copyNoteOf);
  if (notes.some((note) => note === null)) return { seq: 0, notes: new Map() };
  return { seq: raw.seq, notes: new Map(notes.filter((note): note is [string, CopyNote] => note !== null)) };
}

export function writeCopyState(agents: string, state: CopyState): void {
  writeSecure(join(agents, COPY_FILE), JSON.stringify({ version: 1, seq: state.seq, notes: [...state.notes].map(([id, note]) => ({ id, ...note })) }));
}

export function refusalsOf(raw: unknown): Refusal[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item: unknown) => (isRecord(item) && text(item.path) && text(item.reason) ? [{ path: item.path, size: whole(item.size) ? item.size : 0, reason: item.reason }] : []));
}

export function importAnswerOf(raw: unknown): ImportAnswer | null {
  if (!isRecord(raw) || !whole(raw.imported) || !Array.isArray(raw.refused)) return null;
  return { imported: raw.imported, refused: refusalsOf(raw.refused) };
}

export function readMoveRecord(agents: string): MoveRecord {
  const raw = readJson<unknown>(join(agents, MOVE_FILE), null);
  if (raw === null) return NOT_MOVED;
  if (!isRecord(raw) || raw.version !== 1) {
    log.warn('agent-memory: memory-move.json is unreadable, so the move is checked again from the start');
    return NOT_MOVED;
  }
  return {
    moved: raw.moved === true,
    movedAt: whole(raw.movedAt) ? raw.movedAt : null,
    project: textOrNull(raw.project),
    folder: textOrNull(raw.folder),
    removable: raw.removable === true,
    snapshotAt: whole(raw.snapshotAt) ? raw.snapshotAt : null,
    answer: importAnswerOf(raw.answer),
    refusedAfter: refusalsOf(raw.refusedAfter),
    cleaned: raw.cleaned === true,
  };
}

export function writeMoveRecord(agents: string, record: MoveRecord): void {
  writeSecure(join(agents, MOVE_FILE), JSON.stringify({ version: 1, ...record }));
}
