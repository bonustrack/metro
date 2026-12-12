import type { TranscriptEntry } from '@metro-labs/client/api/claude';

export function withNewest(shown: TranscriptEntry[], newest: TranscriptEntry[]): TranscriptEntry[] {
  const last = shown.at(-1)?.uuid;
  const from = last === undefined || last === '' ? -1 : newest.findIndex((entry) => entry.uuid === last);
  const known = new Set(shown.map((entry) => entry.uuid));
  const added = from >= 0 ? newest.slice(from + 1) : newest.filter((entry) => entry.uuid === '' || !known.has(entry.uuid));
  return added.length === 0 ? shown : [...shown, ...added];
}
