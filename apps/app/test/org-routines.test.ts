import { describe, expect, test } from 'bun:test';
import type { ScheduledJob } from '@metro-labs/client/api/schedules';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import {
  DEFAULT_SORT,
  NO_ROUTINE_FILTERS,
  ROUTINE_SORT_START,
  cardLine,
  filterNotes,
  filterRoutines,
  lastRunWords,
  nextRunWords,
  orderRoutines,
  routineBoard,
  routineStatus,
  summaryParts,
  type BoxRead,
  type OrgRoutine,
} from '../src/lib/org-routines.ts';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const MEMORY = 'memory-routine';
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const ahead = (ms: number): string => new Date(NOW + ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

const box = (id: string, name: string | null = id): BoxServer => ({ kind: 'box', id, name, host: `${id}.example.ts.net`, addedAt: '2026-01-01T00:00:00Z', instanceId: null, launchedAt: null, avatar: null, slug: null });

const job = (name: string, over: Partial<ScheduledJob> = {}): ScheduledJob => ({
  id: `cron-agent:${name}`,
  kind: 'cron-agent',
  name,
  schedule: '0 8 * * *',
  command: `/home/agent/${name}`,
  runsAs: 'agent',
  next: null,
  last: null,
  lastResult: null,
  removable: true,
  ...over,
});

const timer = (name: string, over: Partial<ScheduledJob> = {}): ScheduledJob => job(name, { id: `timer:${name}.timer`, kind: 'timer', schedule: '*-*-* 06:00:00', lastResult: 'success', removable: false, ...over });

const live = (server: BoxServer, jobs: ScheduledJob[]): BoxRead => ({ server, state: 'live', jobs, error: null });

const tony = box('tony', 'Tony');
const emma = box('emma', 'Emma');

const rowsOf = (reads: BoxRead[]): OrgRoutine[] => routineBoard(reads, MEMORY).rows;
const titles = (rows: OrgRoutine[]): string[] => rows.map((row) => row.title);

describe('the routines of an organization as one table', () => {
  test('every live box gives its routines as rows that carry the agent, in the order of the agent list, without the memory routine', () => {
    const reads = [live(tony, [job('morning-summary.sh'), job(MEMORY)]), live(emma, [timer('weekly_report', { next: ahead(HOUR), last: ago(HOUR) })])];
    const board = routineBoard(reads, MEMORY);
    expect(board.pending).toBe(false);
    expect(board.notes).toEqual([]);
    expect(board.rows).toEqual([
      {
        key: 'tony:cron-agent:morning-summary.sh',
        href: routeHash({ kind: 'scheduled-job', project: 'tony', id: 'cron-agent:morning-summary.sh' }),
        title: 'Morning summary',
        schedule: 'Every day at 08:00',
        agentId: 'tony',
        agentName: 'Tony',
        agentSeed: 'tony.example.ts.net',
        agentAvatar: null,
        last: null,
        next: null,
        status: 'active',
      },
      {
        key: 'emma:timer:weekly_report.timer',
        href: routeHash({ kind: 'scheduled-job', project: 'emma', id: 'timer:weekly_report.timer' }),
        title: 'Weekly report',
        schedule: 'Every day at 06:00',
        agentId: 'emma',
        agentName: 'Emma',
        agentSeed: 'emma.example.ts.net',
        agentAvatar: null,
        last: ago(HOUR),
        next: ahead(HOUR),
        status: 'active',
      },
    ]);
  });

  test('a routine is failed when its last result is not success, else active when it is a cron routine or a timer with a next run, else not scheduled', () => {
    expect(routineStatus(job('a'))).toBe('active');
    expect(routineStatus(timer('a', { next: ahead(HOUR) }))).toBe('active');
    expect(routineStatus(timer('a'))).toBe('idle');
    expect(routineStatus(timer('a', { next: ahead(HOUR), lastResult: 'exit-code' }))).toBe('failed');
    expect(routineStatus(timer('a', { lastResult: 'timeout' }))).toBe('failed');
    expect(routineStatus(timer('a', { next: ahead(HOUR), lastResult: null }))).toBe('active');
  });

  test('the table waits until every box was probed and every live box answered or failed', () => {
    const pending = (reads: BoxRead[]): boolean => routineBoard(reads, MEMORY).pending;
    expect(pending([])).toBe(false);
    expect(pending([{ server: tony, state: null, jobs: null, error: null }])).toBe(true);
    expect(pending([live(emma, []), { server: tony, state: 'live', jobs: null, error: null }])).toBe(true);
    expect(pending([live(emma, []), { server: tony, state: 'live', jobs: null, error: 'The agent did not answer.' }])).toBe(false);
    expect(pending([live(emma, []), { server: tony, state: 'stopped', jobs: null, error: null }])).toBe(false);
    expect(pending([{ server: tony, state: 'offline', jobs: null, error: null }])).toBe(false);
  });

  test('a server that is down or whose read failed has no rows and one line, even with routines read earlier', () => {
    const earlier = [job('kept')];
    const board = routineBoard(
      [
        { server: tony, state: 'stopped', jobs: earlier, error: null },
        { server: emma, state: 'updating', jobs: null, error: null },
        { server: box('rosa', 'Rosa'), state: 'offline', jobs: null, error: null },
        { server: box('lisa', null), state: 'live', jobs: null, error: 'The agent did not answer.' },
        { server: box('andy', 'Andy'), state: 'live', jobs: null, error: null },
        live(box('suzy', 'Suzy'), [job('only')]),
      ],
      MEMORY,
    );
    expect(titles(board.rows)).toEqual(['Only']);
    expect(board.notes).toEqual([
      { agentId: 'tony', kind: 'down', text: "Tony's server is stopped. Its routines show here once it runs again." },
      { agentId: 'emma', kind: 'down', text: "Emma's server is updating. Its routines show here once it runs again." },
      { agentId: 'rosa', kind: 'down', text: "Rosa's server is not answering. Its routines show here once it runs again." },
      { agentId: 'lisa', kind: 'failed', text: "Could not read lisa.example.ts.net's routines. The agent did not answer." },
      { agentId: 'andy', kind: 'reading', text: "Reading Andy's routines." },
    ]);
    expect(filterNotes(board.notes, null)).toHaveLength(5);
    expect(filterNotes(board.notes, 'emma').map((note) => note.agentId)).toEqual(['emma']);
    expect(filterNotes(board.notes, 'suzy')).toEqual([]);
  });

  test('the default order is failed first, then the soonest next run, then routines with no known next run by name', () => {
    const rows = rowsOf([
      live(tony, [job('zebra'), timer('later', { next: ahead(5 * HOUR) }), timer('broken', { next: ahead(9 * HOUR), lastResult: 'exit-code' }), timer('idle')]),
      live(emma, [timer('soon', { next: ahead(HOUR) }), job('alpha'), job('zebra'), timer('crashed', { lastResult: 'signal' })]),
    ]);
    const ordered = orderRoutines(rows, DEFAULT_SORT);
    expect(ordered.map((row) => `${row.title} ${row.agentName}`)).toEqual(['Broken Tony', 'Crashed Emma', 'Soon Emma', 'Later Tony', 'Alpha Emma', 'Idle Tony', 'Zebra Emma', 'Zebra Tony']);
    expect(titles(rows)[0]).toBe('Zebra');
  });

  test('a column sort orders by that column, keeps unknown times last both ways and keeps the default order between equal rows', () => {
    const rows = rowsOf([
      live(tony, [job('zebra'), timer('later', { next: ahead(5 * HOUR), last: ago(2 * HOUR) }), timer('broken', { next: ahead(9 * HOUR), last: ago(MIN), lastResult: 'exit-code' })]),
      live(emma, [timer('soon', { next: ahead(HOUR), last: ago(3 * HOUR) }), timer('idle')]),
    ]);
    const by = (key: 'routine' | 'agent' | 'last' | 'next' | 'status', dir: 'asc' | 'desc'): string[] => titles(orderRoutines(rows, { key, dir }));
    expect(by('routine', 'asc')).toEqual(['Broken', 'Idle', 'Later', 'Soon', 'Zebra']);
    expect(by('routine', 'desc')).toEqual(['Zebra', 'Soon', 'Later', 'Idle', 'Broken']);
    expect(by('agent', 'asc')).toEqual(['Soon', 'Idle', 'Broken', 'Later', 'Zebra']);
    expect(by('agent', 'desc')).toEqual(['Broken', 'Later', 'Zebra', 'Soon', 'Idle']);
    expect(by('last', 'desc')).toEqual(['Broken', 'Later', 'Soon', 'Idle', 'Zebra']);
    expect(by('last', 'asc')).toEqual(['Soon', 'Later', 'Broken', 'Idle', 'Zebra']);
    expect(by('next', 'asc')).toEqual(['Soon', 'Later', 'Broken', 'Idle', 'Zebra']);
    expect(by('next', 'desc')).toEqual(['Broken', 'Later', 'Soon', 'Idle', 'Zebra']);
    expect(by('status', 'desc')).toEqual(['Broken', 'Soon', 'Later', 'Zebra', 'Idle']);
    expect(by('status', 'asc')).toEqual(['Idle', 'Soon', 'Later', 'Zebra', 'Broken']);
    expect(ROUTINE_SORT_START).toEqual({ default: 'asc', routine: 'asc', agent: 'asc', last: 'desc', next: 'asc', status: 'desc' });
  });

  test('the filters keep a status, an agent and the words searched in the name, the schedule or the agent', () => {
    const rows = rowsOf([
      live(tony, [job('morning-summary'), timer('broken', { lastResult: 'exit-code' }), timer('idle')]),
      live(emma, [job('weekly-report', { schedule: '0 9 * * 1' })]),
    ]);
    const kept = (over: Partial<typeof NO_ROUTINE_FILTERS>): string[] => titles(filterRoutines(rows, { ...NO_ROUTINE_FILTERS, ...over }));
    expect(kept({})).toEqual(['Morning summary', 'Broken', 'Idle', 'Weekly report']);
    expect(kept({ status: 'active' })).toEqual(['Morning summary', 'Weekly report']);
    expect(kept({ status: 'failed' })).toEqual(['Broken']);
    expect(kept({ status: 'idle' })).toEqual(['Idle']);
    expect(kept({ agent: 'emma' })).toEqual(['Weekly report']);
    expect(kept({ agent: 'tony', status: 'active' })).toEqual(['Morning summary']);
    expect(kept({ query: 'mondays' })).toEqual(['Weekly report']);
    expect(kept({ query: 'tony BROK' })).toEqual(['Broken']);
    expect(kept({ query: 'nothing like this' })).toEqual([]);
  });

  test('the summary counts every routine, names the failed ones in red and leaves out a count of zero', () => {
    const rows = rowsOf([live(tony, [job('a'), job('b'), timer('broken', { lastResult: 'exit-code' }), timer('idle')])]);
    expect(summaryParts(rows)).toEqual([
      { text: '4 routines', danger: false },
      { text: '2 active', danger: false },
      { text: '1 failed', danger: true },
      { text: '1 not scheduled', danger: false },
    ]);
    expect(summaryParts(rowsOf([live(tony, [job('a')])]))).toEqual([{ text: '1 routine', danger: false }, { text: '1 active', danger: false }]);
  });

  test('the last and next run are said in words, never guessed: a dash when the box gives no time', () => {
    const [cron, ran, failed, lost] = rowsOf([
      live(tony, [
        job('cron'),
        timer('ran', { last: ago(2 * HOUR), next: ahead(3 * HOUR) }),
        timer('failed', { last: ago(5 * MIN), next: ahead(30 * MIN), lastResult: 'exit-code' }),
        timer('lost', { lastResult: 'exit-code' }),
      ]),
    ]);
    if (cron === undefined || ran === undefined || failed === undefined || lost === undefined) throw new Error('four rows expected');
    expect(lastRunWords(cron, NOW)).toEqual({ text: '—', tone: 'secondary' });
    expect(nextRunWords(cron, NOW)).toEqual({ text: '—', tone: 'secondary' });
    expect(lastRunWords(ran, NOW)).toEqual({ text: '2 h ago' });
    expect(nextRunWords(ran, NOW)).toEqual({ text: 'in 3 h' });
    expect(lastRunWords(failed, NOW)).toEqual({ text: 'Failed 5 min ago', tone: 'danger' });
    expect(nextRunWords(failed, NOW)).toEqual({ text: 'in 30 min' });
    expect(lastRunWords(lost, NOW)).toEqual({ text: 'Failed', tone: 'danger' });
    expect(cardLine(cron, NOW)).toBe('Every day at 08:00 · Tony');
    expect(cardLine(ran, NOW)).toBe('Every day at 06:00 · Tony · Last run 2 h ago');
    expect(cardLine(failed, NOW)).toBe('Every day at 06:00 · Tony · Failed 5 min ago');
    expect(cardLine(lost, NOW)).toBe('Every day at 06:00 · Tony · Failed');
  });
});
