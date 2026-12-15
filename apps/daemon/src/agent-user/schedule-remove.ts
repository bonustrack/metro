import { ApiError } from '@metro-labs/http/api-error';
import { log } from '@metro-labs/core/log';
import { readCrontab, writeCrontab } from './crontab.js';
import { cronJobId, listSchedules, realRunner, type Runner } from './schedules.js';
import type { AgentUser } from './user.js';

const NOT_REMOVABLE = 'Metro cannot delete this job. Ask the agent in chat to remove it.';

export function removeJob(id: string, user: AgentUser | null, runner: Runner = realRunner): void {
  const job = listSchedules(user, runner).find((j) => j.id === id);
  if (job === undefined) throw new ApiError('no such scheduled job', 404);
  if (!job.removable || user === null) throw new ApiError(NOT_REMOVABLE, 409);
  const lines = readCrontab(user, runner);
  const written = lines.at(-1) === '' ? lines.slice(0, -1) : lines;
  const kept = written.filter((line) => cronJobId(line) !== id);
  if (kept.length === written.length) throw new ApiError('no such scheduled job', 404);
  writeCrontab(user, runner, lines, kept);
  log.info({ job: job.name, lines: written.length - kept.length }, 'schedules: deleted, from the page');
}
