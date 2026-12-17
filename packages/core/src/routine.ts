import { isRecord } from './is-record.js';

export const ROUTINE_TITLE_MAX = 80;
export const ROUTINE_PROMPT_MAX = 20_000;
export const ROUTINE_ZONE_MAX = 64;
export const ROUTINE_MONTH_DAY_MAX = 28;

export type RoutineRule =
  | { every: 'hour'; minute: number; zone: string }
  | { every: 'day'; hour: number; minute: number; zone: string }
  | { every: 'week'; days: number[]; hour: number; minute: number; zone: string }
  | { every: 'month'; day: number; hour: number; minute: number; zone: string };

export type RunState = 'starting' | 'running' | 'done' | 'error' | 'stopped' | 'failed';

export const RUN_STATES: readonly RunState[] = ['starting', 'running', 'done', 'error', 'stopped', 'failed'];

export const ROUTINES_PER_ORGANIZATION_MAX = 100;
export const ROUTINE_RUNS_KEPT = 200;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SEARCH_DAYS = 400;

const formats = new Map<string, Intl.DateTimeFormat | null>();

function formatOf(zone: string): Intl.DateTimeFormat | null {
  const known = formats.get(zone);
  if (known !== undefined) return known;
  let made: Intl.DateTimeFormat | null = null;
  try {
    made = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
  } catch {
    made = null;
  }
  formats.set(zone, made);
  return made;
}

export const isZone = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= ROUTINE_ZONE_MAX && formatOf(value) !== null;

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

function wallOf(format: Intl.DateTimeFormat, at: number): Wall {
  const parts = new Map<string, string>(format.formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  const num = (type: string): number => Number(parts.get(type));
  return { year: num('year'), month: num('month'), day: num('day'), hour: num('hour'), minute: num('minute'), weekday: WEEKDAYS.indexOf(parts.get('weekday') ?? '') };
}

function instantOf(format: Intl.DateTimeFormat, wall: Pick<Wall, 'year' | 'month' | 'day' | 'hour' | 'minute'>): number {
  const wanted = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  let guess = wanted;
  for (let pass = 0; pass < 3; pass += 1) {
    const seen = wallOf(format, guess);
    const shown = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    if (shown === wanted) return guess;
    guess += wanted - shown;
  }
  return guess;
}

const whole = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

function daysOf(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 7 || !value.every((day) => whole(day, 0, 6))) return null;
  const days = [...new Set<number>(value)].sort((a, b) => a - b);
  return days.length === value.length ? days : null;
}

function timedRule(value: Record<string, unknown>, zone: string, minute: number): RoutineRule | null {
  const hour = value.hour;
  if (!whole(hour, 0, 23)) return null;
  if (value.every === 'day') return { every: 'day', hour, minute, zone };
  if (value.every === 'week') {
    const days = daysOf(value.days);
    return days === null ? null : { every: 'week', days, hour, minute, zone };
  }
  if (value.every === 'month') return whole(value.day, 1, ROUTINE_MONTH_DAY_MAX) ? { every: 'month', day: value.day, hour, minute, zone } : null;
  return null;
}

export function routineRuleOf(value: unknown): RoutineRule | null {
  if (!isRecord(value) || !isZone(value.zone) || !whole(value.minute, 0, 59)) return null;
  if (value.every === 'hour') return { every: 'hour', minute: value.minute, zone: value.zone };
  return timedRule(value, value.zone, value.minute);
}

function matches(rule: Exclude<RoutineRule, { every: 'hour' }>, wall: Wall): boolean {
  if (rule.every === 'week') return rule.days.includes(wall.weekday);
  if (rule.every === 'month') return rule.day === wall.day;
  return true;
}

function nextHourly(format: Intl.DateTimeFormat, minute: number, after: number): number {
  const start = Math.floor(after / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  for (let step = 0; step < 120; step += 1) {
    const at = start + step * MINUTE_MS;
    if (wallOf(format, at).minute === minute) return at;
  }
  return start;
}

export function nextRun(rule: RoutineRule, after: number): number | null {
  const format = formatOf(rule.zone);
  if (format === null) return null;
  if (rule.every === 'hour') return nextHourly(format, rule.minute, after);
  for (let offset = -1; offset < SEARCH_DAYS; offset += 1) {
    const day = wallOf(format, after + offset * DAY_MS);
    if (!matches(rule, day)) continue;
    const at = instantOf(format, { year: day.year, month: day.month, day: day.day, hour: rule.hour, minute: rule.minute });
    if (at > after) return at;
  }
  return null;
}

const two = (value: number): string => String(value).padStart(2, '0');

const clock = (hour: number, minute: number): string => `${two(hour)}:${two(minute)}`;

function daysWords(days: readonly number[]): string {
  if (days.length === 7) return 'Every day';
  if (days.join() === '1,2,3,4,5') return 'Every weekday';
  const names = days.map((day) => DAY_NAMES[day] ?? '');
  return `Every ${names.length === 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`}`;
}

const ordinal = (day: number): string => `${String(day)}${day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'}`;

export function ruleWords(rule: RoutineRule): string {
  if (rule.every === 'hour') return rule.minute === 0 ? 'Every hour' : `Every hour at ${two(rule.minute)} past`;
  const at = clock(rule.hour, rule.minute);
  if (rule.every === 'day') return `Every day at ${at}`;
  if (rule.every === 'week') return `${daysWords(rule.days)} at ${at}`;
  return `Every month on the ${ordinal(rule.day)} at ${at}`;
}

export const zoneWords = (zone: string): string => zone.replace(/_/g, ' ');
