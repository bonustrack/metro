import { daemonBase } from '../auth/daemon.js';
import { call } from './client.js';
import { filled, isRecord, str } from '../read.js';

export interface ScheduledJob {
  id: string;
  kind: 'timer' | 'cron-agent';
  name: string;
  schedule: string;
  command: string;
  runsAs: string;
  next: string | null;
  last: string | null;
  lastResult: string | null;
  removable: boolean;
}

const KINDS = new Set(['timer', 'cron-agent']);

function toJob(raw: unknown): ScheduledJob | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.kind !== 'string' || !KINDS.has(raw.kind)) return null;
  return {
    id: raw.id,
    kind: raw.kind as ScheduledJob['kind'],
    name: str(raw.name),
    schedule: str(raw.schedule),
    command: str(raw.command),
    runsAs: str(raw.runsAs),
    next: filled(raw.next),
    last: filled(raw.last),
    lastResult: filled(raw.lastResult),
    removable: raw.removable === true,
  };
}

export interface Schedules {
  agentUser: string | null;
  jobs: ScheduledJob[];
}

function toSchedules(body: unknown): Schedules {
  if (!isRecord(body) || !Array.isArray(body.jobs)) throw new Error('Metro returned an unexpected response.');
  return { agentUser: filled(body.agentUser), jobs: body.jobs.map(toJob).filter((j): j is ScheduledJob => j !== null) };
}

export async function fetchSchedules(base: string = daemonBase()): Promise<Schedules> {
  return toSchedules(await call({ method: 'GET', base: `${base}/api/schedules` }));
}

export interface JobDetail extends ScheduledJob {
  definition: string;
  logs: string;
  logSource: string | null;
  script: { path: string; text: string } | null;
}

function toDetail(body: unknown): JobDetail {
  const raw = isRecord(body) ? body.job : null;
  const job = toJob(raw);
  if (job === null || !isRecord(raw)) throw new Error('Metro returned an unexpected response.');
  const script = isRecord(raw.script) && typeof raw.script.path === 'string' && typeof raw.script.text === 'string' ? { path: raw.script.path, text: raw.script.text } : null;
  return { ...job, definition: str(raw.definition), logs: str(raw.logs), logSource: filled(raw.logSource), script };
}

export async function fetchScheduleDetail(id: string): Promise<JobDetail> {
  return toDetail(await call({ method: 'GET', base: `${daemonBase()}/api/schedules`, path: `?id=${encodeURIComponent(id)}` }));
}

const act = (id: string, action: 'run' | 'delete'): Promise<unknown> =>
  call({ method: 'POST', base: `${daemonBase()}/api/schedules`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, action }) });

export async function runSchedule(id: string): Promise<JobDetail> {
  return toDetail(await act(id, 'run'));
}

export async function deleteSchedule(id: string): Promise<void> {
  await act(id, 'delete');
}
