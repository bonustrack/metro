import { describe, expect, test } from 'bun:test';
import { DEFAULT_FILTERS, eventBuckets, filterEntries, filterOptions } from '../src/components/run/filters.js';
import { relatedEntries, type RunEntry } from '../src/components/run/model.js';

const entry = (id: string, extra: Partial<RunEntry> = {}): RunEntry => ({
  id, at: 1_001_000, kind: 'Worker', title: 'Worker started', text: 'Please check the build', sender: 'Alex', senderId: 'sender-one',
  status: 'Observed', worker: 'Unlinked', session: 'session-one', metadata: [], ...extra,
});

describe('Run filtering and links', () => {
  const rows = [entry('one'), entry('two', { sender: 'Jamie', senderId: 'sender-two', text: 'Other task', worker: 'worker-two' })];

  test('combines search and all dimensions without broadening a worker filter', () => {
    const filters = { ...DEFAULT_FILTERS, q: 'BUILD', sender: rows[0]!.senderId, status: 'Observed', kind: 'Worker', time: '5' };
    expect(filterEntries(rows, filters, 1_002_000).map((row) => row.id)).toEqual(['one']);
    expect(filterEntries(rows, { ...filters, worker: 'worker-two' }, 1_002_000)).toEqual([]);
    expect(filterEntries(rows, { ...filters, time: '5' }, 2_000_000)).toEqual([]);
    expect(filterOptions(rows, 'sender').map((option) => option.label)).toEqual(['All people', 'Alex', 'Jamie']);
  });

  test('two workers of the same name have distinct filter labels', () => {
    const people = filterOptions([entry('first'), entry('second', { senderId: 'sender-two' })], 'sender');
    expect(new Set(people.map((option) => option.label)).size).toBe(3);
    expect(people.find((option) => option.value === 'sender-two')?.label).toContain('sender-two');
  });

  test('SDK links require the same session and task or tool call', () => {
    const task = entry('task', { session: 'session-a', worker: 'worker-1' });
    const linked = entry('tool', { session: 'session-a', worker: 'worker-1', toolUseId: 'tool-1' });
    const other = entry('other', { session: 'session-b', worker: 'worker-1' });
    expect(relatedEntries(task, [task, linked, other]).map((row) => row.id)).toEqual(['task', 'tool']);
    expect(relatedEntries(entry('main', { session: 'session-a', worker: 'Main' }), [task, linked])).toEqual([]);
  });

  test('chart buckets count only retained events with bounded bins', () => {
    const data = [entry('early', { at: 60_001 }), entry('later', { at: 120_000 }), entry('late', { at: 120_500 })];
    expect(eventBuckets(data).map((bucket) => bucket.count)).toEqual([1, 2]);
    const wide = eventBuckets([...data, entry('days', { at: 10_000_000_000 })]);
    expect(wide.length).toBeLessThanOrEqual(25);
    expect(wide.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(4);
    expect(eventBuckets([])).toEqual([]);
  });
});
