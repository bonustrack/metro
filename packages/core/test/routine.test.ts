import { describe, expect, test } from 'bun:test';
import { nextRun, routineRuleOf, ruleWords, type RoutineRule } from '../src/routine.ts';

const at = (iso: string): number => Date.parse(iso);
const next = (rule: RoutineRule, after: string): string | null => {
  const found = nextRun(rule, at(after));
  return found === null ? null : new Date(found).toISOString();
};

describe('when a routine runs', () => {
  test('a rule is every hour, day, week or month, with whole numbers and a real time zone', () => {
    expect(routineRuleOf({ every: 'hour', minute: 5, zone: 'UTC', extra: 1 })).toEqual({ every: 'hour', minute: 5, zone: 'UTC' });
    expect(routineRuleOf({ every: 'day', hour: 9, minute: 0, zone: 'Europe/Zurich' })).toEqual({ every: 'day', hour: 9, minute: 0, zone: 'Europe/Zurich' });
    expect(routineRuleOf({ every: 'week', days: [5, 1, 3], hour: 9, minute: 0, zone: 'UTC' })).toEqual({ every: 'week', days: [1, 3, 5], hour: 9, minute: 0, zone: 'UTC' });
    expect(routineRuleOf({ every: 'month', day: 28, hour: 0, minute: 59, zone: 'UTC' })).toEqual({ every: 'month', day: 28, hour: 0, minute: 59, zone: 'UTC' });
    const bad: unknown[] = [
      null,
      'daily',
      { every: 'minute', minute: 0, zone: 'UTC' },
      { every: 'hour', minute: 60, zone: 'UTC' },
      { every: 'hour', minute: 1.5, zone: 'UTC' },
      { every: 'hour', minute: '5', zone: 'UTC' },
      { every: 'day', hour: 24, minute: 0, zone: 'UTC' },
      { every: 'day', minute: 0, zone: 'UTC' },
      { every: 'day', hour: 9, minute: 0, zone: 'Mars/Olympus' },
      { every: 'day', hour: 9, minute: 0, zone: '' },
      { every: 'day', hour: 9, minute: 0, zone: 'x'.repeat(65) },
      { every: 'day', hour: 9, minute: 0 },
      { every: 'week', days: [], hour: 9, minute: 0, zone: 'UTC' },
      { every: 'week', days: [1, 1], hour: 9, minute: 0, zone: 'UTC' },
      { every: 'week', days: [7], hour: 9, minute: 0, zone: 'UTC' },
      { every: 'week', days: 'monday', hour: 9, minute: 0, zone: 'UTC' },
      { every: 'month', day: 0, hour: 9, minute: 0, zone: 'UTC' },
      { every: 'month', day: 29, hour: 9, minute: 0, zone: 'UTC' },
    ];
    for (const value of bad) expect(routineRuleOf(value)).toBeNull();
  });

  test('the next run is the next wall clock time in the zone of the rule, always after now', () => {
    const daily: RoutineRule = { every: 'day', hour: 9, minute: 30, zone: 'Europe/Zurich' };
    expect(next(daily, '2026-12-17T07:00:00.000Z')).toBe('2026-12-17T08:30:00.000Z');
    expect(next(daily, '2026-12-17T08:30:00.000Z')).toBe('2026-12-18T08:30:00.000Z');
    expect(next(daily, '2026-07-01T12:00:00.000Z')).toBe('2026-07-02T07:30:00.000Z');
    expect(next({ every: 'day', hour: 9, minute: 0, zone: 'America/Los_Angeles' }, '2026-12-17T07:00:00.000Z')).toBe('2026-12-17T17:00:00.000Z');
    expect(next({ every: 'day', hour: 9, minute: 0, zone: 'Asia/Kolkata' }, '2026-12-17T07:00:00.000Z')).toBe('2026-12-18T03:30:00.000Z');
    expect(next({ every: 'hour', minute: 15, zone: 'UTC' }, '2026-12-17T07:15:00.000Z')).toBe('2026-12-17T08:15:00.000Z');
    expect(next({ every: 'hour', minute: 15, zone: 'UTC' }, '2026-12-17T07:14:59.000Z')).toBe('2026-12-17T07:15:00.000Z');
    expect(next({ every: 'hour', minute: 0, zone: 'Asia/Kolkata' }, '2026-12-17T07:00:00.000Z')).toBe('2026-12-17T07:30:00.000Z');
  });

  test('a week rule picks its days and a month rule its day, in the zone', () => {
    const weekdays: RoutineRule = { every: 'week', days: [1, 2, 3, 4, 5], hour: 8, minute: 0, zone: 'Europe/Zurich' };
    expect(next(weekdays, '2026-12-18T12:00:00.000Z')).toBe('2026-12-21T07:00:00.000Z');
    expect(next(weekdays, '2026-12-21T06:59:00.000Z')).toBe('2026-12-21T07:00:00.000Z');
    expect(next({ every: 'week', days: [0], hour: 0, minute: 30, zone: 'Pacific/Auckland' }, '2026-12-17T00:00:00.000Z')).toBe('2026-12-19T11:30:00.000Z');
    expect(next({ every: 'month', day: 1, hour: 6, minute: 0, zone: 'UTC' }, '2026-12-17T00:00:00.000Z')).toBe('2027-01-01T06:00:00.000Z');
    expect(next({ every: 'month', day: 28, hour: 6, minute: 0, zone: 'UTC' }, '2027-02-27T00:00:00.000Z')).toBe('2027-02-28T06:00:00.000Z');
  });

  test('the clock change keeps the wall clock time, and an hour that does not exist still runs once that day', () => {
    const daily: RoutineRule = { every: 'day', hour: 9, minute: 0, zone: 'Europe/Zurich' };
    expect(next(daily, '2027-03-27T12:00:00.000Z')).toBe('2027-03-28T07:00:00.000Z');
    expect(next(daily, '2027-10-30T12:00:00.000Z')).toBe('2027-10-31T08:00:00.000Z');
    const gap = next({ every: 'day', hour: 2, minute: 30, zone: 'Europe/Zurich' }, '2027-03-27T12:00:00.000Z');
    expect(gap).not.toBeNull();
    expect(at(gap ?? '') - at('2027-03-28T00:00:00.000Z')).toBeLessThan(3 * 3_600_000);
    const twice: RoutineRule = { every: 'day', hour: 2, minute: 30, zone: 'Europe/Zurich' };
    const first = nextRun(twice, at('2027-10-30T12:00:00.000Z')) ?? 0;
    expect(nextRun(twice, first) ?? 0).toBeGreaterThan(first + 20 * 3_600_000);
  });

  test('a rule reads as plain words', () => {
    expect(ruleWords({ every: 'hour', minute: 0, zone: 'UTC' })).toBe('Every hour');
    expect(ruleWords({ every: 'hour', minute: 5, zone: 'UTC' })).toBe('Every hour at 05 past');
    expect(ruleWords({ every: 'day', hour: 9, minute: 5, zone: 'UTC' })).toBe('Every day at 09:05');
    expect(ruleWords({ every: 'week', days: [1, 2, 3, 4, 5], hour: 8, minute: 0, zone: 'UTC' })).toBe('Every weekday at 08:00');
    expect(ruleWords({ every: 'week', days: [0, 1, 2, 3, 4, 5, 6], hour: 8, minute: 0, zone: 'UTC' })).toBe('Every day at 08:00');
    expect(ruleWords({ every: 'week', days: [1], hour: 8, minute: 0, zone: 'UTC' })).toBe('Every Monday at 08:00');
    expect(ruleWords({ every: 'week', days: [1, 3, 5], hour: 8, minute: 0, zone: 'UTC' })).toBe('Every Monday, Wednesday and Friday at 08:00');
    expect(ruleWords({ every: 'month', day: 1, hour: 8, minute: 0, zone: 'UTC' })).toBe('Every month on the 1st at 08:00');
    expect(ruleWords({ every: 'month', day: 22, hour: 8, minute: 0, zone: 'UTC' })).toBe('Every month on the 22nd at 08:00');
    expect(ruleWords({ every: 'month', day: 13, hour: 8, minute: 0, zone: 'UTC' })).toBe('Every month on the 13th at 08:00');
  });
});
