import type { MemoryKind, MemoryNote, MemoryThread, MemoryUsage, MemoryVersion, NoteList } from '@metro-labs/client/api/agent-memory';
import type { Member } from '@metro-labs/client/api/organization';
import type { Selection } from '@metro-labs/client/selection';
import { whenLabel } from '@metro-labs/client/api/when';
import { isMemoryPath } from '@metro-labs/core/memory-path';
import { storageWords } from './skill-words.js';

export const MOVED_SEGMENT = 'notes';

export interface MemoryFile {
  name: string;
  modifiedAt: string;
}

export type MemoryHome = 'pending' | 'moved' | 'missing' | 'hidden' | 'failed';

export const movedTarget = (project: string, path: string): Selection =>
  path === '' ? { kind: 'memory', project, claudeProject: null, file: null } : { kind: 'memory', project, claudeProject: MOVED_SEGMENT, file: path };

export type NotSetUp = 'pending' | 'held' | 'missing';

export function notSetUp(setup: { memoryHeld: boolean } | undefined, failed: boolean): NotSetUp {
  if (setup === undefined) return failed ? 'missing' : 'pending';
  return setup.memoryHeld ? 'held' : 'missing';
}

export function memoryHome(data: { moved: boolean; hidden?: boolean } | undefined, failed: boolean): MemoryHome {
  if (data?.hidden === true) return 'hidden';
  if (data !== undefined) return data.moved ? 'moved' : 'missing';
  return failed ? 'failed' : 'pending';
}

const iso = (ms: number | null): string => (ms === null ? '' : new Date(ms).toISOString());

export const liveFiles = (notes: readonly MemoryNote[]): MemoryFile[] =>
  notes.filter((note) => !note.deleted).map((note) => ({ name: note.path, bytes: note.size, modifiedAt: iso(note.updatedAt) }));

export const deletedNotes = (notes: readonly MemoryNote[]): MemoryNote[] =>
  notes.filter((note) => note.deleted).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || (a.path < b.path ? -1 : 1));

export const noteAtPath = (memory: Pick<NoteList, 'notes'>, path: string): MemoryNote | null => memory.notes.find((note) => note.path === path) ?? null;

const KIND_WORDS: Record<Exclude<MemoryKind, 'person'>, string> = { agent: 'the agent', routine: 'the memory routine', import: 'the move from the server' };

export function authorWords(kind: MemoryKind, by: string | null, members: readonly Member[], shared = false): string {
  if (kind === 'agent' && shared) return 'an agent';
  if (kind !== 'person') return KIND_WORDS[kind];
  const member = members.find((one) => one.userId === by);
  return member?.name ?? member?.email ?? 'an admin';
}

const when = (ms: number | null, now: number): string | null => (ms === null ? null : whenLabel(iso(ms), now));

export function changeLine(note: Pick<MemoryNote, 'deleted' | 'updatedAt' | 'updatedBy' | 'updatedKind'>, members: readonly Member[], now = Date.now(), shared = false): string {
  const at = when(note.updatedAt, now);
  const tail = at === null ? '' : `, ${at}`;
  if (note.updatedKind === 'import' && !note.deleted) return `Moved from the server${tail}`;
  return `${note.deleted ? 'Deleted' : 'Changed'} by ${authorWords(note.updatedKind, note.updatedBy, members, shared)}${tail}`;
}

export const versionTitle = (version: Pick<MemoryVersion, 'revision' | 'deleted'>): string => (version.deleted ? `Version ${String(version.revision)}: deleted` : `Version ${String(version.revision)}`);

const THREAD_WRITERS: Record<MemoryThread, string> = { main: 'The agent', worker: 'The agent from a worker', chat: 'A metro.box chat' };

const SHARED_THREAD_WRITERS: Record<MemoryThread, string> = { main: 'An agent', worker: 'An agent from a worker', chat: 'A metro.box chat' };

const capitalized = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;

const NAMED_THREAD_WRITERS: Record<MemoryThread, (agent: string) => string> = { main: (agent) => agent, worker: (agent) => `${agent} from a worker`, chat: (agent) => `${agent} in a metro.box chat` };

function namedWriter(version: Pick<MemoryVersion, 'kind' | 'origin' | 'thread'>, agent: string): string | null {
  if (version.kind === 'routine') return `${agent}'s memory routine`;
  if (version.kind !== 'agent' || version.origin === 'key') return null;
  return version.thread === null ? agent : NAMED_THREAD_WRITERS[version.thread](agent);
}

function unnamedWriter(version: Pick<MemoryVersion, 'kind' | 'createdBy' | 'origin' | 'thread' | 'keyLabel'>, members: readonly Member[], shared: boolean): string {
  if (version.kind === 'agent' && version.origin === 'key') return version.keyLabel === null ? 'An access key' : `${version.keyLabel} (access key)`;
  if (version.kind === 'agent' && version.origin === 'box' && version.thread !== null) return (shared ? SHARED_THREAD_WRITERS : THREAD_WRITERS)[version.thread];
  return capitalized(authorWords(version.kind, version.createdBy, members, shared));
}

export function writerWords(version: Pick<MemoryVersion, 'kind' | 'createdBy' | 'origin' | 'thread' | 'keyLabel' | 'agentName'>, members: readonly Member[], shared = false): string {
  const named = shared && version.agentName !== null ? namedWriter(version, version.agentName) : null;
  return named ?? unnamedWriter(version, members, shared);
}

export function versionLine(version: MemoryVersion, members: readonly Member[], now = Date.now(), shared = false): string {
  const parts = [writerWords(version, members, shared), when(version.createdAt, now), version.deleted ? null : storageWords(version.size)];
  return parts.filter((part) => part !== null).join(' · ');
}

export function usageLine(usage: MemoryUsage): string {
  const notes = `${String(usage.notes)} ${usage.notes === 1 ? 'note' : 'notes'}`;
  return `${notes} · ${storageWords(usage.bytes)} of ${storageWords(usage.bytesLimit)} used`;
}

export const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export function newNoteProblem(raw: string, taken: readonly string[]): string | null {
  const path = raw.trim();
  if (!isMemoryPath(path)) return 'Use up to 5 folders and a file name ending in .md, like people/less.md.';
  return taken.includes(path) ? 'Another note already has that path.' : null;
}

export const movePathProblem = (raw: string, from: string, taken: readonly string[]): string | null => (raw.trim() === from ? 'The note is already there.' : newNoteProblem(raw, taken));
