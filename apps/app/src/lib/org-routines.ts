import { agentSeed, serverLabel, type BoxServer, type ServerStatus } from '@metro-labs/client/api/servers';
import type { ScheduledJob } from '@metro-labs/client/api/schedules';
import { whenLabel } from '@metro-labs/client/api/when';
import { routeHash } from '@metro-labs/client/route';
import { matchesQuery, sortRows, timeOf as stampOf, type SortDir, type SortState, type SortValue } from './admin-table.js';
import { routineTitle, scheduleWords } from './routine-words.js';
import { timeOf } from './when-words.js';

export type RoutineStatus = 'failed' | 'active' | 'paused' | 'idle';

export const STATUS_WORD: Record<RoutineStatus, string> = { failed: 'Failed', active: 'Active', paused: 'Paused', idle: 'Not scheduled' };

const NO_TIME = '—';

export interface OrgRoutine {
  key: string;
  href: string;
  title: string;
  schedule: string;
  agentId: string;
  agentName: string;
  agentSeed: string;
  agentAvatar: string | null;
  last: string | null;
  next: string | null;
  status: RoutineStatus;
}

export interface BoxRead {
  server: BoxServer;
  state: ServerStatus['state'] | null;
  jobs: readonly ScheduledJob[] | null;
  error: string | null;
}

type NoteKind = 'down' | 'failed' | 'reading';

export interface ServerNote {
  agentId: string;
  kind: NoteKind;
  text: string;
}

export interface RoutineBoard {
  pending: boolean;
  rows: OrgRoutine[];
  notes: ServerNote[];
}

const DOWN: Record<Exclude<ServerStatus['state'], 'live'>, string> = { stopped: 'is stopped', updating: 'is updating', offline: 'is not answering' };

export function routineStatus(job: ScheduledJob): RoutineStatus {
  if (job.lastResult !== null && job.lastResult !== 'success') return 'failed';
  return job.kind === 'cron-agent' || job.next !== null ? 'active' : 'idle';
}

function routineOf(server: BoxServer, job: ScheduledJob): OrgRoutine {
  return {
    key: `${server.id}:${job.id}`,
    href: routeHash({ kind: 'scheduled-job', project: server.id, id: job.id }),
    title: routineTitle(job.name),
    schedule: scheduleWords(job.schedule),
    agentId: server.id,
    agentName: serverLabel(server),
    agentSeed: agentSeed(server),
    agentAvatar: server.avatar,
    last: job.last,
    next: job.next,
    status: routineStatus(job),
  };
}

const waiting = (read: BoxRead): boolean => read.state === null || (read.state === 'live' && read.jobs === null && read.error === null);

function noteOf(read: BoxRead): ServerNote | null {
  const name = serverLabel(read.server);
  const note = (kind: NoteKind, text: string): ServerNote => ({ agentId: read.server.id, kind, text });
  if (read.state !== null && read.state !== 'live') return note('down', `${name}'s server ${DOWN[read.state]}. Its routines show here once it runs again.`);
  if (read.state === 'live' && read.jobs !== null) return null;
  if (read.state === 'live' && read.error !== null) return note('failed', `Could not read ${name}'s routines. ${read.error}`);
  return note('reading', `Reading ${name}'s routines.`);
}

const rowsOf = (read: BoxRead, hidden: string): OrgRoutine[] =>
  read.state === 'live' ? (read.jobs ?? []).filter((job) => job.name !== hidden).map((job) => routineOf(read.server, job)) : [];

export function routineBoard(reads: readonly BoxRead[], hidden: string): RoutineBoard {
  return {
    pending: reads.some(waiting),
    rows: reads.flatMap((read) => rowsOf(read, hidden)),
    notes: reads.flatMap((read) => noteOf(read) ?? []),
  };
}

interface SummaryPart {
  text: string;
  danger: boolean;
}

export function summaryParts(rows: readonly OrgRoutine[]): SummaryPart[] {
  const count = (status: RoutineStatus): number => rows.filter((row) => row.status === status).length;
  const failed = count('failed');
  const idle = count('idle');
  const paused = count('paused');
  return [
    { text: `${String(rows.length)} ${rows.length === 1 ? 'routine' : 'routines'}`, danger: false },
    { text: `${String(count('active'))} active`, danger: false },
    ...(failed === 0 ? [] : [{ text: `${String(failed)} failed`, danger: true }]),
    ...(paused === 0 ? [] : [{ text: `${String(paused)} paused`, danger: false }]),
    ...(idle === 0 ? [] : [{ text: `${String(idle)} not scheduled`, danger: false }]),
  ];
}

export type StatusFilter = 'all' | RoutineStatus;

export interface RoutineFilters {
  query: string;
  status: StatusFilter;
  agent: string | null;
}

export const NO_ROUTINE_FILTERS: RoutineFilters = { query: '', status: 'all', agent: null };

export function filterRoutines(rows: readonly OrgRoutine[], filters: RoutineFilters): OrgRoutine[] {
  return rows.filter(
    (row) =>
      (filters.status === 'all' || row.status === filters.status) &&
      (filters.agent === null || row.agentId === filters.agent) &&
      matchesQuery(filters.query, [row.title, row.schedule, row.agentName]),
  );
}

export const filterNotes = (notes: readonly ServerNote[], agent: string | null): ServerNote[] => notes.filter((note) => agent === null || note.agentId === agent);

export type RoutineColumn = 'routine' | 'agent' | 'last' | 'next' | 'status';

export type RoutineSortKey = RoutineColumn | 'default';

export const ROUTINE_SORT_START: Record<RoutineSortKey, SortDir> = { default: 'asc', routine: 'asc', agent: 'asc', last: 'desc', next: 'asc', status: 'desc' };

export const DEFAULT_SORT: SortState<RoutineSortKey> = { key: 'default', dir: 'asc' };

const URGENCY: Record<RoutineStatus, number> = { failed: 3, active: 2, paused: 1, idle: 0 };

const SORT_VALUE: Record<RoutineColumn, (row: OrgRoutine) => SortValue> = {
  routine: (row) => row.title,
  agent: (row) => row.agentName,
  last: (row) => stampOf(row.last),
  next: (row) => stampOf(row.next),
  status: (row) => URGENCY[row.status],
};

const byText = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

function soonest(a: number | null, b: number | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a - b;
}

const failedFirst = (a: OrgRoutine, b: OrgRoutine): number => Number(b.status === 'failed') - Number(a.status === 'failed');

function byDefault(a: OrgRoutine, b: OrgRoutine): number {
  return failedFirst(a, b) || soonest(stampOf(a.next), stampOf(b.next)) || byText(a.title, b.title) || byText(a.agentName, b.agentName) || byText(a.key, b.key);
}

const KEEP_ORDER = (): string => '';

export function orderRoutines(rows: readonly OrgRoutine[], sort: SortState<RoutineSortKey>): OrgRoutine[] {
  const ordered = [...rows].sort(byDefault);
  const { key, dir } = sort;
  if (key === 'default') return ordered;
  return sortRows(ordered, { key, dir }, (row, column) => SORT_VALUE[column](row), KEEP_ORDER);
}

interface CellWords {
  text: string;
  tone?: 'danger' | 'secondary';
}

export function lastRunWords(row: OrgRoutine, now: number): CellWords {
  const failed = row.status === 'failed';
  if (row.last === null) return failed ? { text: 'Failed', tone: 'danger' } : { text: NO_TIME, tone: 'secondary' };
  const when = whenLabel(row.last, now);
  return failed ? { text: `Failed ${when}`, tone: 'danger' } : { text: when };
}

export function nextRunWords(row: OrgRoutine, now: number): CellWords {
  return row.next === null ? { text: NO_TIME, tone: 'secondary' } : { text: timeOf(row.next, false, now) };
}

export function cardLine(row: OrgRoutine, now: number): string {
  const last = lastRunWords(row, now);
  const ran = row.last === null || row.status === 'failed' ? last.text : `Last run ${last.text}`;
  return [row.schedule, row.agentName, ran].filter((part) => part !== NO_TIME).join(' · ');
}
