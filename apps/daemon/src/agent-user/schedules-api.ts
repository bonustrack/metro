import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody, sessionRoute } from '@metro-labs/http/api-http';
import { listSchedules } from './schedules.js';
import { runNow, scheduleDetail } from './schedule-detail.js';
import { removeJob } from './schedule-remove.js';
import { agentUser } from './user.js';

const PATH = '/api/schedules';

const queryId = (req: IncomingMessage): string | null => new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('id');

async function answer(req: IncomingMessage): Promise<unknown> {
  const user = agentUser();
  if (req.method === 'GET') {
    const id = queryId(req);
    return id === null ? { agentUser: user?.name ?? null, jobs: listSchedules(user) } : { job: scheduleDetail(id, user) };
  }
  const body = await readJsonBody(req);
  const id = bodyField(body, 'id');
  if (typeof id !== 'string' || id === '') throw new ApiError('id is required', 400);
  const action = bodyField(body, 'action');
  if (action === 'run') return { job: runNow(id, user) };
  if (action !== 'delete') throw new ApiError('action must be run or delete', 400);
  removeJob(id, user);
  return { deleted: true };
}

export function handleSchedulesRequest(req: IncomingMessage, res: ServerResponse): boolean {
  return sessionRoute(req, res, { methods: { [PATH]: ['GET', 'POST'] }, admin: true, label: 'schedules-api' }, () => answer(req));
}
