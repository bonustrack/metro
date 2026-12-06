import { describe, expect, test } from 'bun:test';
import type { MemoryNote } from '@metro-labs/client/api/agent-memory';
import type { MemoryActivity, NoteReads } from '@metro-labs/client/api/memory-usage';
import { everRead, mostRead, namedReads, noActivityWords, noReadsWords, noWritesWords, quietGroups, quietLine, quietStep, readDays, readsLine, READS_COUNTED_FROM, usageTiles } from '../src/lib/memory-usage.ts';

const DAY = 86_400_000;
const LATER = Date.UTC(2027, 1, 20, 12);
const FIRST_WEEK = Date.UTC(2026, 11, 9, 12);

const reads = (id: string, extra: Partial<NoteReads> = {}): NoteReads => ({ id, reads: 0, lastReadAt: null, addedAt: Date.UTC(2026, 10, 1), ...extra });

const note = (id: string, path: string, deleted = false): MemoryNote => ({ id, path, size: 10, revision: 1, updatedAt: null, updatedBy: null, updatedKind: 'agent', deleted });

const usage = (extra: Partial<MemoryActivity> = {}): MemoryActivity => ({ days: 30, since: LATER - 29 * DAY, reads: 0, writes: 0, perDay: [], notes: [], ...extra });

describe("a note's reads", () => {
  test('say how often and when it was last read, in 30 days or since counting began', () => {
    expect(readsLine(reads('a', { reads: 12, lastReadAt: LATER - 2 * DAY }), 30, LATER)).toBe('Read 12 times in 30 days, last 2 d ago');
    expect(readsLine(reads('a', { reads: 1, lastReadAt: LATER - 3_600_000 }), 30, LATER)).toBe('Read once in 30 days, last 1 h ago');
    expect(readsLine(reads('a', { reads: 2, lastReadAt: FIRST_WEEK - 60_000 }), 30, FIRST_WEEK)).toBe('Read twice since December 6, last 1 min ago');
    expect(readsLine(reads('a', { lastReadAt: LATER - 40 * DAY }), 30, LATER)).toContain('Not read in 30 days, last read ');
    expect(readsLine(reads('a'), 30, LATER)).toBe('Not read since December 6, 2026');
    expect(readsLine(reads('a', { addedAt: Date.UTC(2027, 0, 3, 9) }), 30, LATER)).toBe('Not read since January 3, 2027');
    expect(quietLine(reads('a', { lastReadAt: LATER - 2 * DAY }), LATER)).toBe('Last read 2 d ago');
  });
});

describe('the memory page', () => {
  test('counts no day before reads were counted, for the chart and for notes never read', () => {
    expect(readDays([{ day: '2026-12-05', reads: 0, writes: 3 }, { day: '2026-12-06', reads: 1, writes: 0 }]).map((row) => row.day)).toEqual(['2026-12-06']);
    expect(quietStep(reads('a'), READS_COUNTED_FROM + 29 * DAY)).toBeNull();
    expect(quietStep(reads('a'), READS_COUNTED_FROM + 30 * DAY)).toBe(30);
    expect(quietStep(reads('a', { lastReadAt: LATER - 61 * DAY }), LATER)).toBe(60);
    expect(quietStep(reads('a', { lastReadAt: LATER - 95 * DAY }), LATER)).toBe(90);
    expect(quietStep(reads('a', { lastReadAt: LATER - 2 * DAY }), LATER)).toBeNull();
  });

  test('lists the most read live notes by path, and the quiet ones in bands', () => {
    const notes = [note('a', 'MEMORY.md'), note('b', 'people/less.md'), note('c', 'old.md'), note('d', 'gone.md', true)];
    const named = namedReads(usage({ notes: [reads('a', { reads: 9, lastReadAt: LATER }), reads('b', { reads: 9, lastReadAt: LATER }), reads('c', { lastReadAt: LATER - 70 * DAY }), reads('d', { reads: 50, lastReadAt: LATER }), reads('x', { reads: 3 })] }), notes);
    expect(named.map((row) => row.path)).toEqual(['MEMORY.md', 'people/less.md', 'old.md']);
    expect(mostRead(named).map((row) => row.path)).toEqual(['MEMORY.md', 'people/less.md']);
    expect(quietGroups(named, LATER).map((group) => [group.label, group.notes.map((row) => row.path)])).toEqual([['Not read in 60 days', ['old.md']]]);
  });

  test('tiles, and one sentence when nothing was read or written', () => {
    const busy = usage({ reads: 12, writes: 3, notes: [reads('a', { reads: 2, lastReadAt: LATER }), reads('b')] });
    expect(usageTiles(busy, LATER).map((tile) => [tile.label, tile.value, tile.detail])).toEqual([
      ['Reads', '12', 'in the last 30 days'],
      ['Writes', '3', 'in the last 30 days'],
      ['Notes read', '1 of 2', 'read at least once'],
    ]);
    expect(usageTiles(busy, FIRST_WEEK)[0]?.detail).toBe('since December 6');
    expect(everRead(busy)).toBe(true);
    expect(noActivityWords(usage({ days: 7, notes: [reads('a', { lastReadAt: LATER - 40 * DAY })] }))).toBe('No note was read or written in the last 7 days.');
    expect(noActivityWords(usage())).toBe('No note has been read yet. Reads are counted from December 6, 2026, each time a note is read through Metro.');
  });

  test('one sentence instead of an empty chart: no read yet, none in the range, or no write', () => {
    expect(noReadsWords(usage(), true, LATER)).toBe('No note has been read yet: reads count only when a note is read through Metro, and this agent starts once Metro is updated on its server.');
    expect(noReadsWords(usage(), false, LATER)).toBe('No note has been read yet. Reads are counted from December 6, 2026, each time a note is read through Metro.');
    expect(noActivityWords(usage(), true)).toBe(noReadsWords(usage(), true, LATER));
    const quiet = usage({ notes: [reads('a', { lastReadAt: LATER - 40 * DAY })] });
    expect(noReadsWords(quiet, true, LATER)).toBe('No note was read in the last 30 days.');
    expect(noReadsWords({ ...quiet, days: 30 }, true, FIRST_WEEK)).toBe('No note was read since December 6.');
    expect(noWritesWords(7)).toBe('No note was written in the last 7 days.');
  });
});
