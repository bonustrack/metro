import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { handleSchedulesRequest } from '../src/agent-user/schedules-api.ts';
import { auth } from './identity-helper.ts';
import { serveApi, type Served } from './serve.ts';

const OWNER = 'org_01SCHEDULESTEST00000';
let server: Served;
let base = '';

beforeAll(async () => {
  server = await serveApi((req, res) => handleSchedulesRequest(req, res));
  base = server.base;
});

afterAll(async () => {
  await server.close();
});

const call = async (method: string, role: 'admin' | 'member', body?: unknown): Promise<Response> =>
  fetch(`${base}/api/schedules`, {
    method,
    headers: { authorization: await auth(OWNER, role), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('the scheduled jobs of a box', () => {
  test('admin only; Run now names a job and only runs a listed one', async () => {
    expect((await call('GET', 'member')).status).toBe(403);
    const listed = await call('GET', 'admin');
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ jobs: expect.any(Array) as unknown as unknown[] });
    expect((await call('POST', 'admin', {})).status).toBe(400);
    expect((await call('POST', 'admin', { id: 'timer:nope.timer' })).status).toBe(400);
    expect((await call('POST', 'admin', { id: 'timer:nope.timer', action: 'run' })).status).toBe(404);
  });

  test('Delete is for admins, names a job and only removes a listed one', async () => {
    expect((await call('POST', 'member', { id: 'cron-agent:0000000000000000', action: 'delete' })).status).toBe(403);
    expect((await call('POST', 'admin', { action: 'delete' })).status).toBe(400);
    expect((await call('POST', 'admin', { id: 'cron-agent:0000000000000000', action: 'remove' })).status).toBe(400);
    expect((await call('POST', 'admin', { id: 'cron-agent:0000000000000000', action: 'delete' })).status).toBe(404);
  });
});
