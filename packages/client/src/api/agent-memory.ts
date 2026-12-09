import { filled, isRecord, recordOf } from '../read.js';
import { activeAccount } from '../auth/account.js';
import { builtInDaemon } from '../auth/daemon.js';
import { HttpError, JSON_HEADERS, NotFoundError } from './client.js';
import { orgCall } from './org-connectors.js';

export type MemoryKind = 'agent' | 'routine' | 'person' | 'import';

export type MemoryOrigin = 'box' | 'key';

export type MemoryThread = 'main' | 'worker' | 'chat';

export interface MemoryNote {
  id: string;
  path: string;
  size: number;
  revision: number;
  updatedAt: number | null;
  updatedBy: string | null;
  updatedKind: MemoryKind;
  deleted: boolean;
}

export interface MemoryUsage {
  notes: number;
  notesLimit: number;
  bytes: number;
  bytesLimit: number;
  history: number;
  historyLimit: number;
}

export interface MemoryRefusal {
  path: string;
  size: number;
  reason: string;
}

export interface NoteList {
  notes: MemoryNote[];
  usage: MemoryUsage | null;
}

export interface AgentMemory extends NoteList {
  moved: boolean;
  notMoved: MemoryRefusal[];
  hidden?: boolean;
}

export interface MemoryVersion {
  revision: number;
  size: number;
  createdAt: number | null;
  createdBy: string | null;
  kind: MemoryKind;
  deleted: boolean;
  origin: MemoryOrigin | null;
  thread: MemoryThread | null;
  keyLabel: string | null;
  agentName: string | null;
}

export interface MemoryNoteDetail {
  note: MemoryNote;
  text: string | null;
  versions: MemoryVersion[];
}

export interface MemoryVersionDetail extends MemoryVersion {
  text: string | null;
}

export const NOT_MOVED: AgentMemory = { moved: false, notes: [], usage: null, notMoved: [] };

export const NOT_SHARED: AgentMemory = { ...NOT_MOVED, hidden: true };

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
export const memoryBase = (agent: string): string => `${builtInDaemon()}/api/agents/${agent}/memory`;
const json = (body: unknown): { headers: Record<string, string>; body: string } => ({ headers: { ...JSON_HEADERS }, body: JSON.stringify(body) });

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const revisionOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null);
const kindOf = (value: unknown): MemoryKind => (value === 'routine' || value === 'person' || value === 'import' ? value : 'agent');
const originOf = (value: unknown): MemoryOrigin | null => (value === 'box' || value === 'key' ? value : null);
const threadOf = (value: unknown): MemoryThread | null => (value === 'main' || value === 'worker' || value === 'chat' ? value : null);
const listOf = <T>(value: unknown, read: (item: unknown) => T | null): T[] => (Array.isArray(value) ? value.map(read).filter((item): item is T => item !== null) : []);

export function toMemoryNote(value: unknown): MemoryNote | null {
  const revision = isRecord(value) ? revisionOf(value.revision) : null;
  if (!isRecord(value) || revision === null || typeof value.id !== 'string' || value.id === '' || typeof value.path !== 'string' || value.path === '') return null;
  return {
    id: value.id,
    path: value.path,
    size: count(value.size),
    revision,
    updatedAt: time(value.updatedAt),
    updatedBy: filled(value.updatedBy),
    updatedKind: kindOf(value.updatedKind),
    deleted: value.deleted === true,
  };
}

function toUsage(value: unknown): MemoryUsage | null {
  if (!isRecord(value) || !(count(value.notesLimit) > 0) || !(count(value.bytesLimit) > 0)) return null;
  return { notes: count(value.notes), notesLimit: count(value.notesLimit), bytes: count(value.bytes), bytesLimit: count(value.bytesLimit), history: count(value.history), historyLimit: count(value.historyLimit) };
}

function toRefusal(value: unknown): MemoryRefusal | null {
  if (!isRecord(value) || typeof value.path !== 'string' || value.path === '' || typeof value.reason !== 'string') return null;
  return { path: value.path, size: count(value.size), reason: value.reason };
}

export function toNoteList(body: unknown): NoteList {
  if (!isRecord(body) || !Array.isArray(body.notes)) throw unexpected();
  return { notes: listOf(body.notes, toMemoryNote), usage: toUsage(body.usage) };
}

export function toAgentMemory(body: unknown): AgentMemory {
  if (!isRecord(body) || typeof body.moved !== 'boolean') throw unexpected();
  if (!body.moved) return NOT_MOVED;
  return { moved: true, notes: listOf(body.notes, toMemoryNote), usage: toUsage(body.usage), notMoved: listOf(body.notMoved, toRefusal) };
}

function toVersion(value: unknown): MemoryVersion | null {
  const revision = isRecord(value) ? revisionOf(value.revision) : null;
  if (!isRecord(value) || revision === null) return null;
  return {
    revision,
    size: count(value.size),
    createdAt: time(value.createdAt),
    createdBy: filled(value.createdBy),
    kind: kindOf(value.kind),
    deleted: value.deleted === true,
    origin: originOf(value.origin),
    thread: threadOf(value.thread),
    keyLabel: filled(value.keyLabel),
    agentName: filled(value.agentName),
  };
}

const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function oneNote(body: unknown): MemoryNote {
  const note = toMemoryNote(recordOf(body).note);
  if (note === null) throw unexpected();
  return note;
}

export function toMemoryNoteDetail(body: unknown): MemoryNoteDetail {
  const note = oneNote(body);
  return { note, text: note.deleted ? null : textOf(recordOf(body).text), versions: listOf(recordOf(body).versions, toVersion) };
}

export function toMemoryVersionDetail(body: unknown): MemoryVersionDetail {
  const version = toVersion(body);
  if (version === null) throw unexpected();
  return { ...version, text: version.deleted ? null : textOf(recordOf(body).text) };
}

export async function fetchAgentMemory(agent: string): Promise<AgentMemory> {
  try {
    return toAgentMemory(await orgCall({ method: 'GET', base: memoryBase(agent) }));
  } catch (err) {
    if (err instanceof NotFoundError) return activeAccount()?.role === 'admin' ? NOT_MOVED : NOT_SHARED;
    throw err;
  }
}

export interface NoteCalls {
  note: (id: string) => Promise<MemoryNoteDetail>;
  version: (id: string, revision: number) => Promise<MemoryVersionDetail>;
  create: (path: string, text: string) => Promise<MemoryNote>;
  save: (id: string, revision: number, text: string) => Promise<MemoryNote>;
  remove: (id: string, revision: number) => Promise<MemoryNote>;
  restore: (id: string, revision: number) => Promise<MemoryNote>;
  move: (id: string, path: string, revision: number) => Promise<MemoryNote>;
}

export const noteCalls = (base: string): NoteCalls => ({
  note: async (id) => toMemoryNoteDetail(await orgCall({ method: 'GET', base, path: `/${id}` })),
  version: async (id, revision) => toMemoryVersionDetail(await orgCall({ method: 'GET', base, path: `/${id}/versions/${String(revision)}` })),
  create: async (path, text) => oneNote(await orgCall({ method: 'POST', base, ...json({ path, text }) })),
  save: async (id, revision, text) => oneNote(await orgCall({ method: 'PUT', base, path: `/${id}`, ...json({ text, revision }) })),
  remove: async (id, revision) => oneNote(await orgCall({ method: 'DELETE', base, path: `/${id}`, ...json({ revision }) })),
  restore: async (id, revision) => oneNote(await orgCall({ method: 'POST', base, path: `/${id}/restore`, ...json({ revision }) })),
  move: async (id, path, revision) => oneNote(await orgCall({ method: 'POST', base, path: `/${id}/move`, ...json({ path, revision }) })),
});

export const agentNotes = (agent: string): NoteCalls => noteCalls(memoryBase(agent));

export const fetchMemoryNote = (agent: string, id: string): Promise<MemoryNoteDetail> => agentNotes(agent).note(id);

export const fetchMemoryVersion = (agent: string, id: string, revision: number): Promise<MemoryVersionDetail> => agentNotes(agent).version(id, revision);

export const createMemoryNote = (agent: string, path: string, text: string): Promise<MemoryNote> => agentNotes(agent).create(path, text);

export const saveMemoryNote = (agent: string, id: string, revision: number, text: string): Promise<MemoryNote> => agentNotes(agent).save(id, revision, text);

export const deleteMemoryNote = (agent: string, id: string, revision: number): Promise<MemoryNote> => agentNotes(agent).remove(id, revision);

export const restoreMemoryVersion = (agent: string, id: string, revision: number): Promise<MemoryNote> => agentNotes(agent).restore(id, revision);

export const moveMemoryNote = (agent: string, id: string, path: string, revision: number): Promise<MemoryNote> => agentNotes(agent).move(id, path, revision);

export const isStaleNote = (err: unknown): boolean => err instanceof HttpError && err.status === 409;
