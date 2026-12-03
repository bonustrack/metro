import { spawnSync } from 'node:child_process';
import { AgentOutputTooLarge, AgentTimeout, lastLine, type AgentRun, type RunLimits } from './agent-async.js';
import { asUser, SH, type AgentUser } from './user.js';

export interface SyncLimits extends RunLimits {
  input?: string;
}

const codeOf = (err: Error | undefined): unknown => (err as NodeJS.ErrnoException | undefined)?.code;

export function runCommandSync([cmd, argv]: [string, string[]], label: string, limits: SyncLimits): AgentRun {
  const run = spawnSync(cmd, argv, {
    input: limits.input,
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: '/',
    timeout: limits.timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: limits.outputMax,
  });
  if (codeOf(run.error) === 'ETIMEDOUT') throw new AgentTimeout(`${label} did not finish in time as the agent`);
  if (codeOf(run.error) === 'ENOBUFS') throw new AgentOutputTooLarge(`${label} answered more than Metro reads at once`);
  if (run.error !== undefined) throw run.error;
  return { status: run.status, stdout: run.stdout, stderr: lastLine(run.stderr.toString('utf8')) };
}

export const shAsSync = (user: AgentUser | null, script: string, args: readonly string[], limits: SyncLimits): AgentRun =>
  runCommandSync(asUser(user, SH, ['-c', script, 'metro', ...args]), 'sh', limits);
