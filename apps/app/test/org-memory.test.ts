import { describe, expect, test } from 'bun:test';
import type { AgentMemoryUsage, OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import { agentActivityWords, agentNameOf, agentsHoldEveryNote, mostReadLine, notReadShown, orgEverRead, orgNoReadsWords, orgTiles, quietAgents, quietValue, withNotes } from '../src/lib/org-memory.ts';

const DAY = 86_400_000;
const LATER = Date.UTC(2027, 1, 20, 12);
const FIRST_WEEK = Date.UTC(2026, 11, 9, 12);

const agent = (id: string, extra: Partial<AgentMemoryUsage> = {}): AgentMemoryUsage => ({
  id,
  name: id,
  remote: false,
  notes: 0,
  bytes: 0,
  reads: 0,
  writes: 0,
  lastReadAt: null,
  lastWriteAt: null,
  notRead: [{ days: 30, notes: 0 }, { days: 60, notes: 0 }, { days: 90, notes: 0 }],
  ...extra,
});

const bands = (n30: number, n60: number, n90: number): AgentMemoryUsage['notRead'] => [{ days: 30, notes: n30 }, { days: 60, notes: n60 }, { days: 90, notes: n90 }];

const usage = (extra: Partial<OrgMemoryActivity> = {}): OrgMemoryActivity => ({ days: 30, since: LATER - 29 * DAY, reads: 0, writes: 0, notes: 0, bytes: 0, perDay: [], agents: [], people: { reads: 0, lastReadAt: null }, mostRead: [], ...extra });

describe("the organization's memory page", () => {
  test('tiles count reads, writes, notes with their size, and the agents that have notes', () => {
    const busy = usage({ reads: 1200, writes: 3, notes: 40, bytes: 2048, agents: [agent('Emma', { notes: 30 }), agent('Tony', { notes: 10 }), agent('Laptop')] });
    expect(orgTiles(busy, LATER).map((tile) => [tile.label, tile.value, tile.detail])).toEqual([
      ['Reads', '1,200', 'in the last 30 days'],
      ['Writes', '3', 'in the last 30 days'],
      ['Notes', '40', '2 KB'],
      ['Agents with memory', '2 of 3', 'have at least one note'],
    ]);
    expect(orgTiles(busy, FIRST_WEEK)[0]?.detail).toBe('since December 6');
    expect(withNotes(busy).map((row) => row.id)).toEqual(['Emma', 'Tony']);
  });

  test("people's reads from their own tools get a tile of their own, and count as read", () => {
    const read = usage({ reads: 9, people: { reads: 4, lastReadAt: LATER - DAY }, agents: [agent('Emma', { notes: 3 })] });
    expect(orgTiles(read, LATER).map((tile) => [tile.label, tile.value, tile.detail]).slice(0, 2)).toEqual([
      ['Reads', '9', 'in the last 30 days'],
      ['Read by people', '4', 'in the last 30 days, from their own tools'],
    ]);
    expect(orgEverRead(read)).toBe(true);
  });

  test('says why there is no read yet, or that none came in the range', () => {
    const never = usage({ agents: [agent('Emma', { notes: 3 })] });
    expect(orgEverRead(never)).toBe(false);
    expect(orgNoReadsWords(never, LATER)).toBe('No note has been read yet: reads count only when a note is read through Metro, and agents with a server start once Metro is updated on their server.');
    const quiet = usage({ days: 7, agents: [agent('Emma', { notes: 3, lastReadAt: LATER - 40 * DAY })] });
    expect(orgNoReadsWords(quiet, LATER)).toBe('No note was read in the last 7 days.');
  });

  test('an agent is named from the agent list, else from the usage, and its reads and writes are counted', () => {
    const emma = agent('emma0000001', { name: 'emma.tail0000.ts.net', notes: 12, bytes: 31 * 1024, reads: 5, writes: 1, lastWriteAt: LATER - 2 * DAY });
    const servers = [{ id: 'emma0000001', name: 'Emma', host: 'emma.tail0000.ts.net' }] as unknown as Server[];
    expect(agentNameOf(emma, servers)).toBe('Emma');
    expect(agentNameOf(emma, undefined)).toBe('emma.tail0000.ts.net');
    expect(agentNameOf({ id: 'x', name: null }, [])).toBe('Agent');
    expect(agentActivityWords(emma)).toBe('5 reads · 1 write');
  });

  test('a most read note names its agent, its folder and its last read', () => {
    expect(mostReadLine({ agent: 'a', note: 'n', path: 'people/less.md', reads: 3, lastReadAt: LATER - 3_600_000 }, 'Emma', LATER)).toBe('Emma · people · last read 1 h ago');
    expect(mostReadLine({ agent: 'a', note: 'n', path: 'MEMORY.md', reads: 3, lastReadAt: null }, 'Emma', LATER)).toBe('Emma');
  });

  test('not read lists the agents with quiet notes, most first, in words per band', () => {
    const rows = quietAgents(usage({ agents: [agent('Tony', { notRead: bands(0, 2, 0) }), agent('Emma', { notRead: bands(3, 1, 2) }), agent('Laptop')] }));
    expect(rows.map((row) => [row.agent.id, row.line, quietValue(row)])).toEqual([
      ['Emma', '3 not read in 30 days · 1 in 60 days · 2 in 90 days', '6 notes'],
      ['Tony', '2 not read in 60 days', '2 notes'],
    ]);
  });

  test('not read measures only the notes of the agents, so it says none is quiet only when they hold every note shown', () => {
    const people = { reads: 1, lastReadAt: LATER - DAY };
    const agents = [agent('Emma', { notes: 2, lastReadAt: LATER - DAY }), agent('Tony', { notes: 1 }), agent('Laptop')];
    expect(agentsHoldEveryNote(usage({ notes: 3, agents }))).toBe(true);
    expect(agentsHoldEveryNote(usage({ notes: 0 }))).toBe(true);
    expect(agentsHoldEveryNote(usage({ notes: 20 }))).toBe(false);
    expect(agentsHoldEveryNote(usage({ notes: 21, agents: [agent('Emma', { notes: 1 })] }))).toBe(false);
    expect(notReadShown(usage({ notes: 3, agents }))).toBe(true);
    expect(notReadShown(usage({ notes: 3, agents: agents.map((row) => ({ ...row, lastReadAt: null })) }))).toBe(false);
    expect(notReadShown(usage({ notes: 20, people }))).toBe(false);
    expect(notReadShown(usage({ notes: 21, people, agents: [agent('Emma', { notes: 1 })] }))).toBe(false);
    expect(notReadShown(usage({ notes: 21, people, agents: [agent('Emma', { notes: 1, notRead: bands(1, 0, 0) })] }))).toBe(true);
  });
});
