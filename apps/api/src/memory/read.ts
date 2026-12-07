import { isRecord } from '@metro-labs/core/is-record';
import type { SkillThread } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import { agentTokenLabels } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import type { MemoryOrigin } from '@metro-labs/connectors/db/memory-schema';
import { agentSpace, historyLoad, importOf, liveLoad, memorySetUp, noteOf, notesOf, versionOf, versionsOf, type HistoryLoad, type MemoryLoad, type MemorySpace, type VersionRecord } from '@metro-labs/connectors/db/memory';
import { memoryAgentsOf } from '@metro-labs/connectors/db/memory-usage';
import { limitsOf, noNote, sealKey, type MemoryDeps, type MemoryLimits } from '@metro-labs/connectors/memory-model';
import { decodeNote, type Note } from '@metro-labs/connectors/memory-save';
import { memoryKeys, openAnswer, openContent, type MemoryKeys } from '@metro-labs/connectors/memory-seal';
import { noteId, ownedAgent, type Caller, type Place } from './model.js';

export type NoteView = Omit<Note, 'sha256'>;

export interface VersionView {
  revision: number;
  size: number;
  createdAt: number;
  createdBy: string | null;
  kind: VersionRecord['kind'];
  deleted: boolean;
  origin: MemoryOrigin | null;
  thread: SkillThread | null;
  keyLabel: string | null;
  agent: string | null;
  agentName: string | null;
}

export interface MemoryUsage {
  notes: number;
  notesLimit: number;
  bytes: number;
  bytesLimit: number;
  history: number;
  historyLimit: number;
}

export interface Refusal {
  path: string;
  size: number;
  reason: string;
}

export interface NotesAndUsage {
  notes: NoteView[];
  usage: MemoryUsage;
}

export interface MemoryList extends NotesAndUsage {
  moved: boolean;
  notMoved: Refusal[];
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const noteView = (note: Note): NoteView => ({
  id: note.id,
  path: note.path,
  revision: note.revision,
  size: note.size,
  deleted: note.deleted,
  updatedAt: note.updatedAt,
  updatedBy: note.updatedBy,
  updatedKind: note.updatedKind,
});

interface Writers {
  labels: Map<string, string>;
  names: Map<string, string | null>;
}

const writerOf = (row: VersionRecord, space: MemorySpace): string | null => row.agent ?? (space.kind === 'agent' && row.origin !== null ? space.id : null);

const versionView = (row: VersionRecord, space: MemorySpace, writers: Writers): VersionView => {
  const agent = writerOf(row, space);
  return {
    revision: row.revision,
    size: row.size,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    kind: row.kind,
    deleted: row.deleted,
    origin: row.origin,
    thread: row.thread,
    keyLabel: row.origin === 'key' && row.token !== null ? (writers.labels.get(row.token) ?? null) : null,
    agent,
    agentName: agent === null ? null : (writers.names.get(agent) ?? null),
  };
};

async function writersOf(db: Database, caller: Caller, space: MemorySpace, rows: readonly VersionRecord[]): Promise<Writers> {
  const keyed = new Map<string, string[]>();
  for (const row of rows) {
    const agent = writerOf(row, space);
    if (row.origin !== 'key' || row.token === null || agent === null) continue;
    keyed.set(agent, [...new Set([...(keyed.get(agent) ?? []), row.token])]);
  }
  const labels = new Map<string, string>();
  for (const [agent, tokens] of keyed) for (const [token, label] of await agentTokenLabels(db, { agent, owner: caller.owner }, tokens)) labels.set(token, label);
  const named = rows.some((row) => writerOf(row, space) !== null);
  const names = new Map(named ? (await memoryAgentsOf(db, caller.owner)).map((row) => [row.id, row.name]) : []);
  return { labels, names };
}

const usageOf = (limits: MemoryLimits, live: MemoryLoad, history: HistoryLoad): MemoryUsage => ({
  notes: live.notes,
  notesLimit: limits.agentNotes,
  bytes: live.bytes,
  bytesLimit: limits.agentBytes,
  history: history.bytes,
  historyLimit: limits.historyBytes,
});

export function refusalsOf(answer: unknown): Refusal[] {
  const refused = isRecord(answer) && Array.isArray(answer.refused) ? answer.refused : [];
  return refused.flatMap((row: unknown) => (isRecord(row) && typeof row.path === 'string' && typeof row.reason === 'string' ? [{ path: row.path, size: typeof row.size === 'number' ? row.size : 0, reason: row.reason }] : []));
}

async function notesAndUsage(deps: MemoryDeps, caller: Caller, space: MemorySpace, keys: MemoryKeys): Promise<NotesAndUsage> {
  const db = deps.db();
  const notes = (await notesOf(db, caller.owner, space)).map((row) => noteView(decodeNote(keys, row))).sort((a, b) => byCode(a.path, b.path));
  return { notes, usage: usageOf(limitsOf(deps), await liveLoad(db, caller.owner, space), await historyLoad(db, caller.owner, space)) };
}

export async function listMemory(deps: MemoryDeps, caller: Caller, rawAgent: string): Promise<MemoryList> {
  const db = deps.db();
  const agent = await ownedAgent(db, caller, rawAgent);
  const kept = await importOf(db, caller.owner, agent);
  if (kept === null && !(await memorySetUp(db, caller.owner, agent))) return { moved: false, notes: [], usage: usageOf(limitsOf(deps), { notes: 0, bytes: 0 }, { versions: 0, bytes: 0 }), notMoved: [] };
  const keys = memoryKeys(sealKey(deps));
  const listed = await notesAndUsage(deps, caller, agentSpace(agent), keys);
  return { moved: true, ...listed, notMoved: kept === null ? [] : refusalsOf(openAnswer(keys, caller.owner, agent, kept.answer)) };
}

export async function listStoreNotes(deps: MemoryDeps, caller: Caller, place: Place): Promise<NotesAndUsage> {
  const space = await place.find(deps.db());
  return notesAndUsage(deps, caller, space, memoryKeys(sealKey(deps)));
}

async function foundNote(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string): Promise<{ keys: MemoryKeys; space: MemorySpace; note: Note }> {
  const db = deps.db();
  const space = await place.find(db);
  const row = await noteOf(db, caller.owner, space, noteId(rawNote));
  if (row === null) throw noNote();
  const keys = memoryKeys(sealKey(deps));
  return { keys, space, note: decodeNote(keys, row) };
}

const textOf = (keys: MemoryKeys, caller: Caller, space: MemorySpace, row: VersionRecord): string | null =>
  row.content === null ? null : openContent(keys, { owner: caller.owner, space: space.id, note: row.note }, row.revision, row.content).toString('utf8');

export async function readNote(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string): Promise<{ note: NoteView; text: string | null; versions: VersionView[] }> {
  const { keys, space, note } = await foundNote(deps, caller, place, rawNote);
  const versions = await versionsOf(deps.db(), note.id);
  const writers = await writersOf(deps.db(), caller, space, versions);
  const now = versions.find((row) => row.revision === note.revision);
  return { note: noteView(note), text: now === undefined ? null : textOf(keys, caller, space, now), versions: versions.map((row) => versionView(row, space, writers)) };
}

function revisionNumber(raw: string): number {
  const n = /^[1-9][0-9]{0,8}$/.test(raw) ? Number(raw) : 0;
  if (n === 0) throw new ApiError('no such version', 404);
  return n;
}

export async function readVersion(deps: MemoryDeps, caller: Caller, place: Place, rawNote: string, rawRevision: string): Promise<VersionView & { text: string | null }> {
  const { keys, space, note } = await foundNote(deps, caller, place, rawNote);
  const row = await versionOf(deps.db(), note.id, revisionNumber(rawRevision));
  if (row === null) throw new ApiError('no such version', 404);
  return { ...versionView(row, space, await writersOf(deps.db(), caller, space, [row])), text: textOf(keys, caller, space, row) };
}
