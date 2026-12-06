import { isRecord } from '@metro-labs/core/is-record';
import type { SkillThread } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import { agentTokenLabels } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import type { MemoryOrigin } from '@metro-labs/connectors/db/memory-schema';
import { historyLoad, importOf, liveLoad, memoryAgent, memorySetUp, noteOf, notesOf, versionOf, versionsOf, type HistoryLoad, type MemoryLoad, type VersionRecord } from '@metro-labs/connectors/db/memory';
import { limitsOf, noNote, sealKey, type MemoryDeps, type MemoryLimits } from '@metro-labs/connectors/memory-model';
import { decodeNote, type Note } from '@metro-labs/connectors/memory-save';
import { memoryKeys, openAnswer, openContent, type MemoryKeys } from '@metro-labs/connectors/memory-seal';
import { agentId, noAgent, noteId, type Caller } from './model.js';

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

export interface MemoryList {
  moved: boolean;
  notes: NoteView[];
  usage: MemoryUsage;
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

type KeyLabels = Map<string, string>;

const versionView = (row: VersionRecord, labels: KeyLabels): VersionView => ({
  revision: row.revision,
  size: row.size,
  createdAt: row.createdAt,
  createdBy: row.createdBy,
  kind: row.kind,
  deleted: row.deleted,
  origin: row.origin,
  thread: row.thread,
  keyLabel: row.origin === 'key' && row.token !== null ? (labels.get(row.token) ?? null) : null,
});

const keyLabelsOf = (db: Database, caller: Caller, agent: string, rows: readonly VersionRecord[]): Promise<KeyLabels> =>
  agentTokenLabels(db, { agent, owner: caller.owner }, [...new Set(rows.flatMap((row) => (row.origin === 'key' && row.token !== null ? [row.token] : [])))]);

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

export async function ownedAgent(db: Database, caller: Caller, raw: string): Promise<string> {
  const agent = agentId(raw);
  if ((await memoryAgent(db, caller.owner, agent)) === null) throw noAgent();
  return agent;
}

export async function listMemory(deps: MemoryDeps, caller: Caller, rawAgent: string): Promise<MemoryList> {
  const db = deps.db();
  const agent = await ownedAgent(db, caller, rawAgent);
  const limits = limitsOf(deps);
  const kept = await importOf(db, caller.owner, agent);
  if (kept === null && !(await memorySetUp(db, caller.owner, agent))) return { moved: false, notes: [], usage: usageOf(limits, { notes: 0, bytes: 0 }, { versions: 0, bytes: 0 }), notMoved: [] };
  const keys = memoryKeys(sealKey(deps));
  const notes = (await notesOf(db, caller.owner, agent)).map((row) => noteView(decodeNote(keys, row))).sort((a, b) => byCode(a.path, b.path));
  const usage = usageOf(limits, await liveLoad(db, caller.owner, agent), await historyLoad(db, caller.owner, agent));
  return { moved: true, notes, usage, notMoved: kept === null ? [] : refusalsOf(openAnswer(keys, caller.owner, agent, kept.answer)) };
}

async function foundNote(deps: MemoryDeps, caller: Caller, rawAgent: string, rawNote: string): Promise<{ keys: MemoryKeys; agent: string; note: Note }> {
  const db = deps.db();
  const agent = await ownedAgent(db, caller, rawAgent);
  const row = await noteOf(db, caller.owner, agent, noteId(rawNote));
  if (row === null) throw noNote();
  const keys = memoryKeys(sealKey(deps));
  return { keys, agent, note: decodeNote(keys, row) };
}

const textOf = (keys: MemoryKeys, caller: Caller, agent: string, row: VersionRecord): string | null =>
  row.content === null ? null : openContent(keys, { owner: caller.owner, agent, note: row.note }, row.revision, row.content).toString('utf8');

export async function readNote(deps: MemoryDeps, caller: Caller, rawAgent: string, rawNote: string): Promise<{ note: NoteView; text: string | null; versions: VersionView[] }> {
  const { keys, agent, note } = await foundNote(deps, caller, rawAgent, rawNote);
  const versions = await versionsOf(deps.db(), note.id);
  const labels = await keyLabelsOf(deps.db(), caller, agent, versions);
  const now = versions.find((row) => row.revision === note.revision);
  return { note: noteView(note), text: now === undefined ? null : textOf(keys, caller, agent, now), versions: versions.map((row) => versionView(row, labels)) };
}

function revisionNumber(raw: string): number {
  const n = /^[1-9][0-9]{0,8}$/.test(raw) ? Number(raw) : 0;
  if (n === 0) throw new ApiError('no such version', 404);
  return n;
}

export async function readVersion(deps: MemoryDeps, caller: Caller, rawAgent: string, rawNote: string, rawRevision: string): Promise<VersionView & { text: string | null }> {
  const { keys, agent, note } = await foundNote(deps, caller, rawAgent, rawNote);
  const row = await versionOf(deps.db(), note.id, revisionNumber(rawRevision));
  if (row === null) throw new ApiError('no such version', 404);
  return { ...versionView(row, await keyLabelsOf(deps.db(), caller, agent, [row])), text: textOf(keys, caller, agent, row) };
}
