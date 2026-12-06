import { filled, isRecord } from '../read.js';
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

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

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

export function toMemoryUsage(body: unknown): MemoryActivity {
  const days = isRecord(body) && (body.days === 7 || body.days === 30) ? body.days : null;
  const since = isRecord(body) ? time(body.since) : null;
  if (!isRecord(body) || days === null || since === null || !Array.isArray(body.perDay)) throw unexpected();
  return { days, since, reads: count(body.reads), writes: count(body.writes), perDay: kept(body.perDay, dayOf), notes: kept(body.notes, noteOf) };
}

export const fetchMemoryUsage = async (agent: string, days: UsageDays, signal?: AbortSignal): Promise<MemoryActivity> =>
  toMemoryUsage(await orgCall({ method: 'GET', base: memoryBase(agent), path: `/usage?days=${String(days)}`, signal }));
