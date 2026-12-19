import type { ToolResult } from '@metro-labs/core/stations/types';
import { errResult, ok } from '../mcp/ctx.js';
import type { ComputerHost } from './host.js';
import { JOBS_LIVE_MAX, type JobState } from './jobs.js';
import type { ComputerSession } from './session.js';

export const WAIT_MAX_MS = 600_000;

const seconds = (ms: number): string => `${String(Math.round(ms / 1000))} s`;

const said = (output: string): string => (output === '' ? '(no new output)' : output);

function stateAnswer(state: JobState): ToolResult {
  const { id, ended } = state;
  const output = said(state.output);
  if (ended === null) return ok(`${id} is running (${seconds(state.ms)}).\n${output}`);
  if (ended.failed !== undefined) return errResult(`${id} could not be started as the agent: ${ended.failed}\n${output}`);
  if (state.stopped) return ok(`${id} was stopped with bash_kill after ${seconds(state.ms)}.\n${output}`);
  if (ended.status === 0) return ok(`${id} ended with exit code 0 after ${seconds(state.ms)}.\n${output}`);
  if (ended.status === null) return errResult(`${id} was ended by signal ${ended.signal ?? 'unknown'} after ${seconds(state.ms)}.\n${output}`);
  return errResult(`${id} ended with exit code ${String(ended.status)} after ${seconds(state.ms)}.\n${output}`);
}

export function startJob(host: ComputerHost, command: string, session: ComputerSession): ToolResult {
  const dir = session.dirIn(host.home);
  const id = session.jobs.start(host.job(command, dir));
  if (id === null) return errResult(`bash: ${String(JOBS_LIVE_MAX)} background jobs already run in this session; wait for one to end or stop one with bash_kill`);
  return ok(
    `Started ${id} in the background as the agent, in ${dir}. ` +
      'Read what it prints with bash_output and stop it with bash_kill. It stops when this session closes.',
  );
}

function jobIdOf(tool: string, raw: unknown): string | ToolResult {
  return typeof raw === 'string' && raw !== '' ? raw : errResult(`${tool}: job_id must name a background job, as text`);
}

const unknownJob = (tool: string, id: string): ToolResult => errResult(`${tool}: there is no background job ${id} in this session`);

export async function bashOutputTool(_host: ComputerHost, args: Record<string, unknown>, session: ComputerSession): Promise<ToolResult> {
  const id = jobIdOf('bash_output', args.job_id);
  if (typeof id !== 'string') return id;
  const wait = args.wait_ms ?? 0;
  if (typeof wait !== 'number' || !Number.isInteger(wait) || wait < 0 || wait > WAIT_MAX_MS)
    return errResult(`bash_output: wait_ms must be a whole number of milliseconds from 0 to ${String(WAIT_MAX_MS)}`);
  await session.jobs.waitFor(id, wait);
  const state = session.jobs.read(id);
  return state === null ? unknownJob('bash_output', id) : stateAnswer(state);
}

export async function bashKillTool(_host: ComputerHost, args: Record<string, unknown>, session: ComputerSession): Promise<ToolResult> {
  const id = jobIdOf('bash_kill', args.job_id);
  if (typeof id !== 'string') return id;
  const state = await session.jobs.kill(id);
  return state === null ? unknownJob('bash_kill', id) : stateAnswer(state);
}
