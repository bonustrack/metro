import { errMsg } from '@metro-labs/core/log';
import { rootHelper } from '../metro-user/privilege.js';
import { runCommandSync } from './agent-sync.js';
import { agentUser, asUser } from './user.js';

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr?: string;
}

const CRONTAB_LIMITS = { timeoutMs: 20_000, outputMax: 1024 * 1024 };

function agentCrontab(args: string[], input?: string): RunResult {
  const at = args.indexOf('-u');
  const rest = at < 0 ? args : args.filter((_, i) => i !== at && i !== at + 1);
  try {
    const run = runCommandSync(asUser(agentUser(), 'crontab', rest), 'crontab', { ...CRONTAB_LIMITS, input });
    return { status: run.status, stdout: run.stdout.toString('utf8'), stderr: run.stderr };
  } catch (err) {
    return { status: null, stdout: '', stderr: errMsg(err) };
  }
}

function systemctl(args: string[]): { status: number | null; stdout: string } | null {
  if (args[0] === 'daemon-reload') return { status: rootHelper(['daemon-reload']).status, stdout: '' };
  if (args[0] === 'start') return { status: rootHelper(['start-job', args[args.length - 1] ?? '']).status, stdout: '' };
  return null;
}

export function helperRun(file: string, args: string[], input?: string): RunResult | null {
  if (file === 'crontab') return agentCrontab(args, input);
  if (file === 'systemctl') return systemctl(args);
  return null;
}
