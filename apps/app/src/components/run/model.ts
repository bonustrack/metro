export type EntryKind = 'Tool' | 'Worker' | 'Approval' | 'Error' | 'System';

export interface RunEntry {
  id: string;
  at: number;
  kind: EntryKind;
  title: string;
  text: string;
  sender: string;
  senderId: string;
  status: string;
  worker: string;
  session: string;
  toolUseId?: string;
  metadata: readonly (readonly [string, string])[];
}

export const short = (value: string, length = 32): string => value.length > length ? `${value.slice(0, length - 1)}…` : value;

function isoTime(at: number): string | undefined {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export const clock = (at: number): string => isoTime(at)?.slice(-13, -5) ?? 'Invalid time';
export const stamp = (at: number): string => isoTime(at)?.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC') ?? 'Invalid time';

interface TimeRange { start: number; end: number }
export const sameTimeRange = (range: TimeRange | null, other: TimeRange): boolean => range?.start === other.start && range.end === other.end;

export function relatedEntries(entry: RunEntry, entries: RunEntry[]): RunEntry[] {
  return entries.filter((other) => other.session === entry.session && (
    (entry.worker !== 'Unlinked' && entry.worker !== 'Main' && other.worker === entry.worker)
    || (entry.toolUseId !== undefined && other.toolUseId === entry.toolUseId)
    || other.id === entry.id
  )).sort((a, b) => a.at - b.at);
}

const FNV_PRIME = 0x01000193;

function fnv(text: string, seed: number): string {
  let hash = seed;
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export const runKey = (id: string): string => `${fnv(id, 0x811c9dc5)}${fnv(id, 0x9e3779b9)}`;
