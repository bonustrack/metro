import { ApiError } from '@metro-labs/http/api-error';
import { liveNotesAdded, memoryReadsPerDay, memoryReadsPerNote, memoryWritesPerDay, type MemoryUsageRange } from '@metro-labs/connectors/db/memory-usage';
import type { MemoryDeps } from '@metro-labs/connectors/memory-model';
import type { Caller } from './model.js';
import { ownedAgent } from './read.js';

const DAY_MS = 86_400_000;
const RANGES = [7, 30] as const;

type Days = (typeof RANGES)[number];

interface DayUsage {
  day: string;
  reads: number;
  writes: number;
}

interface NoteUsage {
  id: string;
  reads: number;
  lastReadAt: number | null;
  addedAt: number | null;
}

export interface MemoryUsageAnswer {
  days: Days;
  since: number;
  reads: number;
  writes: number;
  perDay: DayUsage[];
  notes: NoteUsage[];
}

function daysOf(raw: string | null): Days {
  if (raw === null) return 7;
  const days = RANGES.find((range) => String(range) === raw);
  if (days === undefined) throw new ApiError('days must be 7 or 30.', 400);
  return days;
}

const dayText = (at: number): string => new Date(at).toISOString().slice(0, 10);

const sum = (rows: readonly DayUsage[], field: 'reads' | 'writes'): number => rows.reduce((total, row) => total + row[field], 0);

export async function memoryUsage(deps: MemoryDeps, caller: Caller, rawAgent: string, rawDays: string | null): Promise<MemoryUsageAnswer> {
  const days = daysOf(rawDays);
  const db = deps.db();
  const agent = await ownedAgent(db, caller, rawAgent);
  const until = Math.floor(deps.now() / DAY_MS) * DAY_MS + DAY_MS;
  const range: MemoryUsageRange = { owner: caller.owner, agent, since: until - days * DAY_MS, until };
  const [reads, writes, perNote, live] = await Promise.all([memoryReadsPerDay(db, range), memoryWritesPerDay(db, range), memoryReadsPerNote(db, range), liveNotesAdded(db, caller.owner, agent)]);
  const readsOn = new Map(reads.map((row) => [row.day, row.reads]));
  const writesOn = new Map(writes.map((row) => [row.day, row.writes]));
  const perDay = Array.from({ length: days }, (_, at) => {
    const day = dayText(range.since + at * DAY_MS);
    return { day, reads: readsOn.get(day) ?? 0, writes: writesOn.get(at) ?? 0 };
  });
  const readsOf = new Map(perNote.map((row) => [row.note, row]));
  const notes = live
    .map((row) => {
      const counted = readsOf.get(row.note);
      return { id: row.note, reads: counted?.reads ?? 0, lastReadAt: counted?.lastReadAt ?? null, addedAt: row.addedAt };
    })
    .sort((a, b) => b.reads - a.reads || (a.id < b.id ? -1 : 1));
  return { days, since: range.since, reads: sum(perDay, 'reads'), writes: sum(perDay, 'writes'), perDay, notes };
}
