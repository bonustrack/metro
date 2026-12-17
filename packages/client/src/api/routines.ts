import { RUN_STATES, routineRuleOf, type RoutineRule, type RunState } from '@metro-labs/core/routine';
import { builtInDaemon } from '../auth/daemon.js';
import { filled, isRecord, str } from '../read.js';
import { call, JSON_HEADERS, NotFoundError } from './client.js';

export type RoutinePause = 'maker_left' | 'no_server';

export interface RoutineRun {
  chat: string;
  at: number;
  state: RunState;
  error: string | null;
}

export interface Routine {
  id: string;
  agent: string;
  title: string;
  rule: RoutineRule | null;
  enabled: boolean;
  paused: RoutinePause | null;
  nextAt: number | null;
  lastAt: number | null;
  by: string | null;
  manage: boolean;
  last: RoutineRun | null;
}

export interface RoutinePage {
  routine: Routine;
  prompt: string;
  runs: RoutineRun[];
}

export interface RoutineInput {
  agent: string;
  title: string;
  prompt: string;
  rule: RoutineRule;
}

export type RoutineChange = Partial<Omit<RoutineInput, 'agent'>> & { enabled?: boolean };

const UNEXPECTED = 'metro.box returned an unexpected answer.';
const PAUSES: readonly unknown[] = ['maker_left', 'no_server'];

const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function runOf(raw: unknown): RoutineRun | null {
  if (!isRecord(raw) || typeof raw.chat !== 'string') return null;
  const at = time(raw.at);
  const state = RUN_STATES.find((known) => known === raw.state);
  return at === null || state === undefined ? null : { chat: raw.chat, at, state, error: filled(raw.error) };
}

function routineOf(raw: unknown): Routine | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.agent !== 'string') return null;
  return {
    id: raw.id,
    agent: raw.agent,
    title: str(raw.title),
    rule: routineRuleOf(raw.rule),
    enabled: raw.enabled === true,
    paused: PAUSES.includes(raw.paused) ? (raw.paused as RoutinePause) : null,
    nextAt: time(raw.nextAt),
    lastAt: time(raw.lastAt),
    by: isRecord(raw.by) ? filled(raw.by.name) : null,
    manage: raw.manage === true,
    last: runOf(raw.last),
  };
}

function pageOf(body: unknown): RoutinePage {
  const raw = isRecord(body) ? body.routine : null;
  const routine = routineOf(raw);
  if (routine === null || !isRecord(raw) || !isRecord(body)) throw new Error(UNEXPECTED);
  const runs = Array.isArray(body.runs) ? body.runs.map(runOf).filter((run): run is RoutineRun => run !== null) : [];
  return { routine, prompt: str(raw.prompt), runs };
}

const base = (): string => `${builtInDaemon()}/api/routines`;

export async function fetchRoutines(): Promise<Routine[] | null> {
  try {
    const body = await call({ method: 'GET', base: base() });
    if (!isRecord(body) || !Array.isArray(body.routines)) throw new Error(UNEXPECTED);
    return body.routines.map(routineOf).filter((routine): routine is Routine => routine !== null);
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export async function fetchRoutine(id: string): Promise<RoutinePage> {
  return pageOf(await call({ method: 'GET', base: base(), path: `/${id}` }));
}

export async function createRoutine(input: RoutineInput): Promise<RoutinePage> {
  return pageOf(await call({ method: 'POST', base: base(), headers: JSON_HEADERS, body: JSON.stringify(input) }));
}

export async function changeRoutine(id: string, change: RoutineChange): Promise<RoutinePage> {
  return pageOf(await call({ method: 'PATCH', base: base(), path: `/${id}`, headers: JSON_HEADERS, body: JSON.stringify(change) }));
}

export async function runRoutine(id: string): Promise<RoutinePage> {
  return pageOf(await call({ method: 'POST', base: base(), path: `/${id}/run` }));
}

export async function deleteRoutine(id: string): Promise<void> {
  await call({ method: 'DELETE', base: base(), path: `/${id}` });
}
