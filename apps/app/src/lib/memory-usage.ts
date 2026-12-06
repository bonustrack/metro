import type { MemoryNote } from '@metro-labs/client/api/agent-memory';
import type { MemoryDay, MemoryActivity, NoteReads } from '@metro-labs/client/api/memory-usage';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { whenLabel } from '@metro-labs/client/api/when';
import { countWords, type StatTile } from './call-stats.js';
import { daysWords } from './skill-usage.js';

const DAY_MS = 86_400_000;
const MOST_READ = 5;

export const READS_COUNTED_FROM = Date.UTC(2026, 11, 6);

export const NOTE_READS_DAYS: UsageDays = 30;

const dateWords = (at: number): string => new Date(at).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

export const READS_NOTE = `Reads are counted from ${dateWords(READS_COUNTED_FROM)}, each time a note is read through Metro.`;

export const QUIET_NOTE = 'A note shows here once it has gone 30 days without a read.';

export const NONE_QUIET = 'No note has gone 30 days without a read.';

const iso = (at: number): string => new Date(at).toISOString();

export const readsWords = (count: number): string => (count === 1 ? '1 read' : `${countWords(count)} reads`);

export const writesWords = (count: number): string => (count === 1 ? '1 write' : `${countWords(count)} writes`);

const timesWords = (count: number): string => (count === 1 ? 'once' : count === 2 ? 'twice' : `${countWords(count)} times`);

const rangeStart = (days: UsageDays, now: number): number => Math.floor(now / DAY_MS) * DAY_MS - (days - 1) * DAY_MS;

const SINCE_COUNTED = `since ${new Date(READS_COUNTED_FROM).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' })}`;

const countedAll = (days: UsageDays, now: number): boolean => rangeStart(days, now) >= READS_COUNTED_FROM;

const readWindowWords = (days: UsageDays, now = Date.now()): string => (countedAll(days, now) ? `in ${String(days)} days` : SINCE_COUNTED);

export const readRangeWords = (days: UsageDays, now = Date.now()): string => (countedAll(days, now) ? daysWords(days) : SINCE_COUNTED);

const quietSince = (note: Pick<NoteReads, 'lastReadAt' | 'addedAt'>): number => note.lastReadAt ?? Math.max(note.addedAt ?? 0, READS_COUNTED_FROM);

const notReadSince = (note: Pick<NoteReads, 'lastReadAt' | 'addedAt'>): string => `Not read since ${dateWords(quietSince(note))}`;

export function readsLine(note: NoteReads, days: UsageDays, now = Date.now()): string {
  if (note.lastReadAt === null) return notReadSince(note);
  const last = whenLabel(iso(note.lastReadAt), now);
  if (note.reads === 0) return `Not read ${readWindowWords(days, now)}, last read ${last}`;
  return `Read ${timesWords(note.reads)} ${readWindowWords(days, now)}, last ${last}`;
}

export const quietLine = (note: NoteReads, now = Date.now()): string => (note.lastReadAt === null ? notReadSince(note) : `Last read ${whenLabel(iso(note.lastReadAt), now)}`);

export function usageTiles(usage: MemoryActivity, now = Date.now()): StatTile[] {
  const read = usage.notes.filter((note) => note.reads > 0).length;
  return [
    { label: 'Reads', value: countWords(usage.reads), detail: readRangeWords(usage.days, now), danger: false },
    { label: 'Writes', value: countWords(usage.writes), detail: daysWords(usage.days), danger: false },
    { label: 'Notes read', value: `${countWords(read)} of ${countWords(usage.notes.length)}`, detail: 'read at least once', danger: false },
  ];
}

export const readDays = (perDay: readonly MemoryDay[]): MemoryDay[] => perDay.filter((row) => Date.parse(`${row.day}T00:00:00.000Z`) >= READS_COUNTED_FROM);

export const everRead = (usage: Pick<MemoryActivity, 'notes'>): boolean => usage.notes.some((note) => note.lastReadAt !== null);

const NOT_READ_YET = 'No note has been read yet';

export const notReadYetWords = (server: boolean): string =>
  server ? `${NOT_READ_YET}: reads count only when a note is read through Metro, and this agent starts once Metro is updated on its server.` : `${NOT_READ_YET}. ${READS_NOTE}`;

export const ORG_NOT_READ_YET = `${NOT_READ_YET}: reads count only when a note is read through Metro, and agents with a server start once Metro is updated on their server.`;

export const noReadsInRangeWords = (days: UsageDays, now = Date.now()): string => `No note was read ${readRangeWords(days, now)}.`;

export const noWritesWords = (days: UsageDays): string => `No note was written ${daysWords(days)}.`;

export function noReadsWords(usage: Pick<MemoryActivity, 'notes' | 'days'>, server: boolean, now = Date.now()): string {
  return everRead(usage) ? noReadsInRangeWords(usage.days, now) : notReadYetWords(server);
}

export function noActivityWords(usage: MemoryActivity, server = false): string {
  return everRead(usage) ? `No note was read or written ${daysWords(usage.days)}.` : notReadYetWords(server);
}

export interface NamedReads extends NoteReads {
  path: string;
}

export function namedReads(usage: Pick<MemoryActivity, 'notes'>, notes: readonly MemoryNote[]): NamedReads[] {
  const paths = new Map(notes.filter((note) => !note.deleted).map((note) => [note.id, note.path]));
  return usage.notes.flatMap((note) => {
    const path = paths.get(note.id);
    return path === undefined ? [] : [{ ...note, path }];
  });
}

export const mostRead = (notes: readonly NamedReads[]): NamedReads[] =>
  notes.filter((note) => note.reads > 0).sort((a, b) => b.reads - a.reads || (a.path < b.path ? -1 : 1)).slice(0, MOST_READ);

export type QuietStep = 30 | 60 | 90;

export interface QuietGroup {
  step: QuietStep;
  label: string;
  notes: NamedReads[];
}

const QUIET_ORDER: readonly QuietStep[] = [30, 60, 90];

export function quietStep(note: Pick<NoteReads, 'lastReadAt' | 'addedAt'>, now = Date.now()): QuietStep | null {
  const quiet = (now - quietSince(note)) / DAY_MS;
  if (!(quiet >= 30)) return null;
  return quiet >= 90 ? 90 : quiet >= 60 ? 60 : 30;
}

const byQuiet = (a: NamedReads, b: NamedReads): number => quietSince(a) - quietSince(b) || (a.path < b.path ? -1 : 1);

export function quietGroups(notes: readonly NamedReads[], now = Date.now()): QuietGroup[] {
  return QUIET_ORDER.map((step) => ({ step, label: `Not read in ${String(step)} days`, notes: notes.filter((note) => quietStep(note, now) === step).sort(byQuiet) })).filter((group) => group.notes.length > 0);
}
