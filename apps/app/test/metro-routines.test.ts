import { describe, expect, test } from 'bun:test';
import type { Routine, RoutinePage, RoutineRun } from '@metro-labs/client/api/routines';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { KEPT_NOTE, draftOf, inputOfDraft, metroRow, metroStatus, ruleOfDraft, scheduleLine, withKept, type RoutineDraft } from '../src/lib/metro-routines.ts';
import { summaryParts } from '../src/lib/org-routines.ts';

const AT = Date.parse('2026-12-18T08:00:00Z');
const box = (id: string, name: string): BoxServer => ({ kind: 'box', id, name, host: `${id}.example.ts.net`, addedAt: '2026-01-01T00:00:00Z', instanceId: null, launchedAt: null, avatar: null, slug: null });
const run = (state: RoutineRun['state']): RoutineRun => ({ chat: 'chat0000001', at: AT, state, error: null });
const routine = (over: Partial<Routine> = {}): Routine => ({
  id: 'rtn00000001',
  agent: 'agent000001',
  title: 'Morning summary',
  rule: { every: 'day', hour: 9, minute: 0, zone: 'Europe/Zurich' },
  enabled: true,
  paused: null,
  nextAt: AT + 3_600_000,
  lastAt: null,
  by: 'Alice',
  manage: true,
  last: null,
  ...over,
});
const draft = (over: Partial<RoutineDraft> = {}): RoutineDraft => ({ ...draftOf(null, 'agent000001', 'Europe/Zurich'), title: 'Morning summary', prompt: 'Sum up the day.', ...over });

describe('a routine made on metro.box in the Scheduled list', () => {
  test('its status is paused when off, failed when its last run failed, else active', () => {
    expect(metroStatus(routine())).toBe('active');
    expect(metroStatus(routine({ last: run('done') }))).toBe('active');
    expect(metroStatus(routine({ last: run('running') }))).toBe('active');
    expect(metroStatus(routine({ last: run('failed') }))).toBe('failed');
    expect(metroStatus(routine({ last: run('error') }))).toBe('failed');
    expect(metroStatus(routine({ enabled: false, last: run('failed') }))).toBe('paused');
  });

  test('its row links to its page and names its agent', () => {
    const row = metroRow(routine({ last: run('done') }), [box('agent000001', 'Emma')]);
    expect(row).toMatchObject({ key: 'metro:rtn00000001', title: 'Morning summary', schedule: 'Every day at 09:00', agentName: 'Emma', status: 'active' });
    expect(row.href).toBe(routeHash({ kind: 'org-routine', id: 'rtn00000001' }));
    expect(row.last).toBe(new Date(AT).toISOString());
    expect(row.next).toBe(new Date(AT + 3_600_000).toISOString());
    expect(metroRow(routine({ rule: null, nextAt: null }), [])).toMatchObject({ schedule: 'No schedule', agentName: 'Agent', next: null, last: null });
    expect(scheduleLine({ every: 'day', hour: 9, minute: 0, zone: 'America/New_York' })).toBe('Every day at 09:00 · America/New York time');
  });

  test('the list waits for them, shows them first, and says when they could not be read', () => {
    const board = { pending: false, rows: [], notes: [] };
    expect(withKept(board, { routines: undefined, error: null }, []).pending).toBe(true);
    expect(withKept(board, { routines: null, error: null }, [])).toEqual(board);
    const listed = withKept(board, { routines: [routine(), routine({ id: 'rtn00000002', enabled: false })], error: null }, []);
    expect(listed.rows.map((row) => row.key)).toEqual(['metro:rtn00000001', 'metro:rtn00000002']);
    expect(summaryParts(listed.rows).map((part) => part.text)).toEqual(['2 routines', '1 active', '1 paused']);
    const failed = withKept(board, { routines: undefined, error: 'metro.box did not answer.' }, []);
    expect(failed.pending).toBe(false);
    expect(failed.notes).toEqual([{ agentId: KEPT_NOTE, kind: 'failed', text: 'Could not read the routines made on metro.box. metro.box did not answer.' }]);
    expect(withKept(board, { routines: [routine()], error: 'later failure' }, []).notes).toEqual([]);
  });
});

describe('the routine form', () => {
  test('a new routine starts every day at 09:00 in the device zone', () => {
    expect(inputOfDraft(draft())).toEqual({ agent: 'agent000001', title: 'Morning summary', prompt: 'Sum up the day.', rule: { every: 'day', hour: 9, minute: 0, zone: 'Europe/Zurich' } });
  });

  test('each schedule kind makes its rule', () => {
    expect(ruleOfDraft(draft({ every: 'hour', minute: ' 5 ' }))).toEqual({ every: 'hour', minute: 5, zone: 'Europe/Zurich' });
    expect(ruleOfDraft(draft({ time: '7h30' }))).toEqual({ every: 'day', hour: 7, minute: 30, zone: 'Europe/Zurich' });
    expect(ruleOfDraft(draft({ time: ' 23:59 ' }))).toEqual({ every: 'day', hour: 23, minute: 59, zone: 'Europe/Zurich' });
    expect(ruleOfDraft(draft({ every: 'week', days: [5, 1], time: '8:05' }))).toEqual({ every: 'week', days: [1, 5], hour: 8, minute: 5, zone: 'Europe/Zurich' });
    expect(ruleOfDraft(draft({ every: 'month', day: '28', time: '00:00' }))).toEqual({ every: 'month', day: 28, hour: 0, minute: 0, zone: 'Europe/Zurich' });
  });

  test('a bad field names what to fix', () => {
    for (const time of ['', '9', '24:00', '09:60', '9am', '09:0', '1e1:00']) expect(ruleOfDraft(draft({ time }))).toBe('Write the time like 09:00.');
    for (const minute of ['', '60', '-1', '1.5', 'x', '100']) expect(ruleOfDraft(draft({ every: 'hour', minute }))).toBe('The minute is a number from 0 to 59.');
    for (const day of ['', '0', '29', '31', 'x']) expect(ruleOfDraft(draft({ every: 'month', day }))).toBe('The day of the month is a number from 1 to 28.');
    expect(ruleOfDraft(draft({ every: 'week', days: [] }))).toBe('Choose at least one day.');
    expect(inputOfDraft(draft({ agent: null }))).toBe('Choose an agent.');
    expect(inputOfDraft(draft({ title: '   ' }))).toBe('Give the routine a name.');
    expect(inputOfDraft(draft({ title: 'x'.repeat(81) }))).toBe('The name is 80 characters at most.');
    expect(inputOfDraft(draft({ prompt: ' \n ' }))).toBe('Say what the agent should do.');
    expect(inputOfDraft(draft({ prompt: 'x'.repeat(20_001) }))).toBe('What to do is 20000 characters at most.');
  });

  test('an edit starts from the routine and keeps its own time zone', () => {
    const page = (rule: Routine['rule']): RoutinePage => ({ routine: routine({ rule }), prompt: 'Sum up the day.', runs: [] });
    const weekly = draftOf(page({ every: 'week', days: [1, 3], hour: 7, minute: 5, zone: 'Asia/Tokyo' }), 'agent000001', 'Europe/Zurich');
    expect(weekly).toMatchObject({ agent: 'agent000001', title: 'Morning summary', prompt: 'Sum up the day.', every: 'week', days: [1, 3], time: '07:05', zone: 'Asia/Tokyo' });
    expect(ruleOfDraft(weekly)).toEqual({ every: 'week', days: [1, 3], hour: 7, minute: 5, zone: 'Asia/Tokyo' });
    const hourly = draftOf(page({ every: 'hour', minute: 15, zone: 'UTC' }), 'agent000001', 'Europe/Zurich');
    expect(ruleOfDraft(hourly)).toEqual({ every: 'hour', minute: 15, zone: 'UTC' });
    const monthly = draftOf(page({ every: 'month', day: 12, hour: 18, minute: 0, zone: 'UTC' }), 'agent000001', 'Europe/Zurich');
    expect(ruleOfDraft(monthly)).toEqual({ every: 'month', day: 12, hour: 18, minute: 0, zone: 'UTC' });
    expect(draftOf(page(null), 'agent000001', 'Europe/Zurich')).toMatchObject({ every: 'day', time: '09:00', zone: 'Europe/Zurich' });
  });
});
