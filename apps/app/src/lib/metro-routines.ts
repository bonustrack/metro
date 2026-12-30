import { isZone, ROUTINE_MONTH_DAY_MAX, ROUTINE_PROMPT_MAX, ROUTINE_TITLE_MAX, ruleWords, zoneWords, type RoutineRule, type RunState } from '@metro-labs/core/routine';
import type { Routine, RoutineInput, RoutinePage, RoutinePause, RoutineRun } from '@metro-labs/client/api/routines';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import type { OrgRoutine, RoutineBoard, RoutineStatus } from './org-routines.js';

type Every = RoutineRule['every'];

export const EVERY_CHOICES: readonly { value: Every; label: string }[] = [
  { value: 'hour', label: 'Every hour' },
  { value: 'day', label: 'Every day' },
  { value: 'week', label: 'Every week' },
  { value: 'month', label: 'Every month' },
];

export const DAY_CHOICES: readonly { value: string; label: string }[] = [
  { value: '1', label: 'Mon' },
  { value: '2', label: 'Tue' },
  { value: '3', label: 'Wed' },
  { value: '4', label: 'Thu' },
  { value: '5', label: 'Fri' },
  { value: '6', label: 'Sat' },
  { value: '0', label: 'Sun' },
];

export const RUN_WORD: Record<RunState, string> = { starting: 'Starting', running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped', failed: 'Failed' };

export const PAUSE_WORDS: Record<RoutinePause, string> = {
  maker_left: 'Paused: the person who made this routine left the organization, so it cannot run any more.',
  no_server: 'Paused: its agent has no server. Resume it once the agent has one.',
  no_access: 'Paused: the person who made this routine no longer has access to its agent.',
};

const NO_SCHEDULE = 'No schedule';
const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

export const runFailed = (run: RoutineRun | null): boolean => run?.state === 'failed' || run?.state === 'error';

export function metroStatus(routine: Routine): RoutineStatus {
  if (!routine.enabled) return 'paused';
  return runFailed(routine.last) ? 'failed' : 'active';
}

export const scheduleOf = (rule: RoutineRule | null): string => (rule === null ? NO_SCHEDULE : ruleWords(rule));

export const scheduleLine = (rule: RoutineRule | null): string => (rule === null ? NO_SCHEDULE : `${ruleWords(rule)} · ${zoneWords(rule.zone)} time`);

export function metroRow(routine: Routine, servers: readonly Server[]): OrgRoutine {
  const server = servers.find((known) => known.id === routine.agent);
  return {
    key: `metro:${routine.id}`,
    href: routeHash({ kind: 'org-routine', id: routine.id }),
    title: routine.title,
    schedule: scheduleOf(routine.rule),
    agentId: routine.agent,
    agentName: server === undefined ? 'Agent' : serverLabel(server),
    agentSeed: server === undefined ? routine.agent : agentSeed(server),
    agentAvatar: server?.avatar ?? null,
    last: iso(routine.last?.at ?? routine.lastAt),
    next: iso(routine.nextAt),
    status: metroStatus(routine),
  };
}

export const KEPT_NOTE = 'metro';

interface KeptRead {
  routines: Routine[] | null | undefined;
  error: string | null;
}

export function withKept(board: RoutineBoard, kept: KeptRead, servers: readonly Server[]): RoutineBoard {
  const failed = kept.routines === undefined && kept.error !== null;
  return {
    pending: board.pending || (kept.routines === undefined && kept.error === null),
    rows: [...(kept.routines ?? []).map((routine) => metroRow(routine, servers)), ...board.rows],
    notes: failed ? [{ agentId: KEPT_NOTE, kind: 'failed', text: `Could not read the routines made on metro.box. ${kept.error ?? ''}` }, ...board.notes] : board.notes,
  };
}

export interface RoutineDraft {
  agent: string | null;
  title: string;
  prompt: string;
  every: Every;
  time: string;
  minute: string;
  days: number[];
  day: string;
  zone: string;
}

export function deviceZone(): string {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isZone(zone) ? zone : 'UTC';
  } catch {
    return 'UTC';
  }
}

const two = (value: number): string => String(value).padStart(2, '0');

const BLANK: Omit<RoutineDraft, 'agent' | 'zone'> = { title: '', prompt: '', every: 'day', time: '09:00', minute: '0', days: [1, 2, 3, 4, 5], day: '1' };

function ruleFields(rule: RoutineRule): Partial<RoutineDraft> {
  if (rule.every === 'hour') return { every: 'hour', minute: String(rule.minute), zone: rule.zone };
  const time = `${two(rule.hour)}:${two(rule.minute)}`;
  if (rule.every === 'week') return { every: 'week', time, days: rule.days, zone: rule.zone };
  return rule.every === 'month' ? { every: 'month', time, day: String(rule.day), zone: rule.zone } : { every: 'day', time, zone: rule.zone };
}

export function draftOf(page: RoutinePage | null, agent: string | null, zone: string): RoutineDraft {
  if (page === null) return { ...BLANK, agent, zone };
  const { routine } = page;
  return { ...BLANK, agent: routine.agent, zone, title: routine.title, prompt: page.prompt, ...(routine.rule === null ? {} : ruleFields(routine.rule)) };
}

const TIME_RE = /^\s*([01]?\d|2[0-3])\s*[:h.]\s*([0-5]\d)\s*$/i;
const WHOLE_RE = /^\s*\d{1,2}\s*$/;
const BAD_TIME = 'Write the time like 09:00.';

function wholeOf(text: string, min: number, max: number): number | null {
  const value = WHOLE_RE.test(text) ? Number(text) : Number.NaN;
  return value >= min && value <= max ? value : null;
}

function timedRule(draft: RoutineDraft, hour: number, minute: number): RoutineRule | string {
  const { zone } = draft;
  if (draft.every === 'week') return draft.days.length === 0 ? 'Choose at least one day.' : { every: 'week', days: [...draft.days].sort((a, b) => a - b), hour, minute, zone };
  if (draft.every !== 'month') return { every: 'day', hour, minute, zone };
  const day = wholeOf(draft.day, 1, ROUTINE_MONTH_DAY_MAX);
  return day === null ? `The day of the month is a number from 1 to ${String(ROUTINE_MONTH_DAY_MAX)}.` : { every: 'month', day, hour, minute, zone };
}

export function ruleOfDraft(draft: RoutineDraft): RoutineRule | string {
  if (draft.every === 'hour') {
    const minute = wholeOf(draft.minute, 0, 59);
    return minute === null ? 'The minute is a number from 0 to 59.' : { every: 'hour', minute, zone: draft.zone };
  }
  const found = TIME_RE.exec(draft.time);
  return found === null ? BAD_TIME : timedRule(draft, Number(found[1]), Number(found[2]));
}

function textProblem(draft: RoutineDraft): string | null {
  const title = draft.title.trim();
  if (title === '') return 'Give the routine a name.';
  if (title.length > ROUTINE_TITLE_MAX) return `The name is ${String(ROUTINE_TITLE_MAX)} characters at most.`;
  const prompt = draft.prompt.trim();
  if (prompt === '') return 'Say what the agent should do.';
  return prompt.length > ROUTINE_PROMPT_MAX ? `What to do is ${String(ROUTINE_PROMPT_MAX)} characters at most.` : null;
}

export function inputOfDraft(draft: RoutineDraft): RoutineInput | string {
  if (draft.agent === null) return 'Choose an agent.';
  const problem = textProblem(draft);
  if (problem !== null) return problem;
  const rule = ruleOfDraft(draft);
  return typeof rule === 'string' ? rule : { agent: draft.agent, title: draft.title.trim(), prompt: draft.prompt.trim(), rule };
}
