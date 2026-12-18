import { readFileSync } from 'node:fs';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg } from '@metro-labs/core/log';
import type { RunnerActivity } from '@metro-labs/core/runner-activity';
import { ApiError } from '@metro-labs/http/api-error';
import { runCommand } from '../agent-user/agent-async.js';
import { asAgent } from '../agent-user/user.js';
import { readAgentActivity } from './runner-activity.js';

function identity(pid: number): { started: string; zombie: boolean } | null {
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { started: fields[19] ?? '', zombie: fields[0] === 'Z' };
  } catch {
    return null;
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return isRecord(err) && err.code === 'EPERM';
  }
}

export function sdkAlive(activity: RunnerActivity | null): activity is RunnerActivity {
  if (activity === null) return false;
  const found = identity(activity.pid);
  if (found?.zombie === true) return false;
  if (activity.procStart !== undefined && found !== null && activity.procStart !== found.started) return false;
  if (activity.procStart === undefined && activity.phase === 'stopped') return false;
  return pidAlive(activity.pid);
}

function assertIdentity(activity: RunnerActivity): void {
  const found = identity(activity.pid);
  if (activity.pid === process.pid || activity.procStart === undefined || activity.procStart !== found?.started)
    throw new ApiError('The Agent SDK is still running outside tmux, but its process identity cannot be verified safely. Stop that metro agent process from its terminal.', 503);
}

const KILL_LIMITS = { timeoutMs: 10_000, outputMax: 64 * 1024 };

async function signalled(signal: string, pid: number): Promise<string | null> {
  try {
    const run = await runCommand(asAgent('kill', [signal, String(pid)]), 'kill', KILL_LIMITS);
    return run.status === 0 ? null : run.stderr || `exit ${String(run.status)}`;
  } catch (err) {
    return errMsg(err);
  }
}

const BUSY_PHASES: ReadonlySet<string> = new Set(['working', 'compacting', 'approval']);
const LIVE_CALL: ReadonlySet<string> = new Set(['started', 'accepted', 'queued', 'speaking']);

export function agentBusy(activity: RunnerActivity | null): boolean {
  if (!sdkAlive(activity)) return false;
  if (activity.workers > 0 || activity.pending > 0 || activity.approvals > 0) return true;
  if (BUSY_PHASES.has(activity.mainPhase)) return true;
  return activity.callState !== undefined && LIVE_CALL.has(activity.callState);
}

export async function stopSdkRunner(home: string, cancelActive = false): Promise<boolean> {
  const activity = await readAgentActivity(home);
  if (!sdkAlive(activity)) return false;
  assertIdentity(activity);
  const signal = cancelActive && activity.cancelSignal === 'SIGUSR2' ? '-USR2' : '-TERM';
  const failure = await signalled(signal, activity.pid);
  if (failure !== null && sdkAlive(activity)) throw new ApiError(`The Agent SDK could not be stopped: ${failure}`, 503);
  return true;
}
