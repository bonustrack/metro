import { filled, isRecord } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { memoryBase } from './agent-memory.js';
import { orgCall } from './org-connectors.js';
import type { UsageDays } from './skill-usage.js';

export interface MemoryDay {
  day: string;
  reads: number;
  writes: number;
}

export interface NoteReads {
  id: string;
  reads: number;
  lastReadAt: number | null;
  addedAt: number | null;
}

export interface MemoryActivity {
  days: UsageDays;
  since: number;
  reads: number;
  writes: number;
  perDay: MemoryDay[];
  notes: NoteReads[];
}

export type QuietDays = 30 | 60 | 90;

export interface NotReadBand {
  days: QuietDays;
  notes: number;
}

export interface AgentMemoryUsage {
  id: string;
  name: string | null;
  remote: boolean;
  notes: number;
  bytes: number;
  reads: number;
  writes: number;
  lastReadAt: number | null;
  lastWriteAt: number | null;
  notRead: NotReadBand[];
}

export interface ReadNote {
  agent: string;
  note: string;
  path: string;
  reads: number;
  lastReadAt: number | null;
}

export interface PeopleReads {
  reads: number;
  lastReadAt: number | null;
}

export interface OrgMemoryActivity {
  days: UsageDays;
  since: number;
  reads: number;
  writes: number;
  notes: number;
  bytes: number;
  perDay: MemoryDay[];
  agents: AgentMemoryUsage[];
  people: PeopleReads;
  mostRead: ReadNote[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const QUIET: readonly QuietDays[] = [30, 60, 90];

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const kept = <T>(rows: unknown, read: (value: unknown) => T | null): T[] => (Array.isArray(rows) ? rows.map(read).filter((row): row is T => row !== null) : []);

function dayOf(value: unknown): MemoryDay | null {
  if (!isRecord(value) || typeof value.day !== 'string' || !DAY_RE.test(value.day)) return null;
  return { day: value.day, reads: count(value.reads), writes: count(value.writes) };
}

function noteOf(value: unknown): NoteReads | null {
  const id = isRecord(value) ? filled(value.id) : null;
  if (!isRecord(value) || id === null) return null;
  return { id, reads: count(value.reads), lastReadAt: time(value.lastReadAt), addedAt: time(value.addedAt) };
}

interface Head {
  days: UsageDays;
  since: number;
  body: Record<string, unknown>;
}

function headOf(body: unknown): Head {
  const days = isRecord(body) && (body.days === 7 || body.days === 30) ? body.days : null;
  const since = isRecord(body) ? time(body.since) : null;
  if (!isRecord(body) || days === null || since === null || !Array.isArray(body.perDay)) throw unexpected();
  return { days, since, body };
}

export function toMemoryUsage(value: unknown): MemoryActivity {
  const { days, since, body } = headOf(value);
  return { days, since, reads: count(body.reads), writes: count(body.writes), perDay: kept(body.perDay, dayOf), notes: kept(body.notes, noteOf) };
}

function bandsOf(value: unknown): NotReadBand[] {
  const rows = kept(value, (row) => (isRecord(row) ? row : null));
  return QUIET.map((days) => ({ days, notes: count(rows.find((row) => row.days === days)?.notes) }));
}

function agentOf(value: unknown): AgentMemoryUsage | null {
  const id = isRecord(value) ? filled(value.id) : null;
  if (!isRecord(value) || id === null) return null;
  return {
    id,
    name: filled(value.name),
    remote: value.kind === 'remote',
    notes: count(value.notes),
    bytes: count(value.bytes),
    reads: count(value.reads),
    writes: count(value.writes),
    lastReadAt: time(value.lastReadAt),
    lastWriteAt: time(value.lastWriteAt),
    notRead: bandsOf(value.notRead),
  };
}

function readNoteOf(value: unknown): ReadNote | null {
  if (!isRecord(value)) return null;
  const agent = filled(value.agent);
  const note = filled(value.note);
  const path = filled(value.path);
  if (agent === null || note === null || path === null) return null;
  return { agent, note, path, reads: count(value.reads), lastReadAt: time(value.lastReadAt) };
}

const peopleOf = (value: unknown): PeopleReads => (isRecord(value) ? { reads: count(value.reads), lastReadAt: time(value.lastReadAt) } : { reads: 0, lastReadAt: null });

export function toOrgMemoryUsage(value: unknown): OrgMemoryActivity {
  const { days, since, body } = headOf(value);
  return {
    days,
    since,
    reads: count(body.reads),
    writes: count(body.writes),
    notes: count(body.notes),
    bytes: count(body.bytes),
    perDay: kept(body.perDay, dayOf),
    agents: kept(body.agents, agentOf),
    people: peopleOf(body.people),
    mostRead: kept(body.mostRead, readNoteOf),
  };
}

const daysQuery = (days: UsageDays): string => `/usage?days=${String(days)}`;

export const fetchMemoryUsage = async (agent: string, days: UsageDays, signal?: AbortSignal): Promise<MemoryActivity> =>
  toMemoryUsage(await orgCall({ method: 'GET', base: memoryBase(agent), path: daysQuery(days), signal }));

export const fetchOrgMemoryUsage = async (days: UsageDays, signal?: AbortSignal): Promise<OrgMemoryActivity> =>
  toOrgMemoryUsage(await orgCall({ method: 'GET', base: `${builtInDaemon()}/api/memory`, path: daysQuery(days), signal }));
