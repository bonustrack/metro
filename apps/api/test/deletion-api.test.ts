import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { Server } from 'node:http';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { JwksKeys } from '@metro-labs/http/user-token';
import { handleDeletionApiRequest, type DeletionApiDeps } from '../src/deletion.js';
import type { DeletionRow } from '../src/db/servers.js';
import { auth, request, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { OPEN_GATE } from './machine-open.ts';

const AGENT = 'srv00000001';
const UNNAMED = 'srv00000002';
const HOST = 'throwaway.agents.metro.box';
const agentRow = (): DeletionRow => ({ id: AGENT, owner: TEST_OWNER, host: HOST, name: 'throwaway-47' });
const unnamedRow = (): DeletionRow => ({ id: UNNAMED, owner: TEST_OWNER, host: 'tony.agents.metro.box', name: null });

let rows: Record<string, DeletionRow> = {};
let removed: string[] = [];

const deps: DeletionApiDeps = {
  lookup: (owner, id) => {
    const row = rows[id];
    return owner === TEST_OWNER && row !== undefined ? Promise.resolve(row) : Promise.reject(new ApiError('no such server', 404));
  },
  remove: (owner, id) => {
    removed.push(`${owner} ${id}`);
    return Promise.resolve({ id, host: HOST });
  },
  keys: new JwksKeys('http://127.0.0.1:1/nowhere'),
  gate: OPEN_GATE,
};

let server: Server;
let base = '';

beforeAll(async () => {
  deps.keys = await testKeys();
  ({ server, base } = await serve((req, res) => handleDeletionApiRequest(req, res, deps)));
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  rows = { [AGENT]: agentRow(), [UNNAMED]: unnamedRow() };
  removed = [];
});

const call = async (method: string, path: string, body?: unknown, role: 'admin' | 'member' = 'admin', who = TEST_OWNER): Promise<Response> =>
  request(`${base}${path}`, method, await auth(who, role), body);

const pathOf = (id = AGENT): string => `/api/servers/${id}/deletion`;
const errorOf = async (res: Response): Promise<string> => ((await res.json()) as { error: string }).error;

describe('what the dialog shows', () => {
  test('an unsigned request is refused', async () => {
    expect((await fetch(`${base}${pathOf()}`)).status).toBe(401);
  });

  test('the name to type and the address, nothing else', async () => {
    const res = await call('GET', pathOf(), undefined, 'member');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deletable: true, name: 'throwaway-47', host: HOST });
  });

  test('an agent with no name is named by its address', async () => {
    expect(await (await call('GET', pathOf(UNNAMED))).json()).toEqual({ deletable: true, name: 'tony.agents.metro.box', host: 'tony.agents.metro.box' });
  });
});

describe('deleting', () => {
  test('removes only its row, logged with who and for whom', async () => {
    const info = spyOn(log, 'info');
    try {
      const res = await call('POST', pathOf(), { name: 'throwaway-47' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: true, name: 'throwaway-47' });
      expect(info).toHaveBeenCalledWith({ by: 'user_01ABC', owner: TEST_OWNER, agent: AGENT, host: HOST }, 'deletion: the agent left the list');
    } finally {
      info.mockRestore();
    }
    expect(removed).toEqual([`${TEST_OWNER} ${AGENT}`]);
  });

  test('the fields an older dialog sends beside the name are ignored', async () => {
    const res = await call('POST', pathOf(), { name: 'throwaway-47', instanceId: 'i-0b0c0000000000001', state: 'running', volumeIds: ['vol-0b0c0000000000001'] });
    expect(res.status).toBe(200);
    expect(removed).toEqual([`${TEST_OWNER} ${AGENT}`]);
  });

  test('another organization cannot even see the server', async () => {
    expect((await call('GET', pathOf(), undefined, 'admin', TEST_STRANGER)).status).toBe(404);
    expect((await call('POST', pathOf(), { name: 'throwaway-47' }, 'admin', TEST_STRANGER)).status).toBe(404);
    expect(removed).toEqual([]);
  });

  test('a member who is not an admin is refused', async () => {
    expect((await call('POST', pathOf(), { name: 'throwaway-47' }, 'member')).status).toBe(403);
    expect(removed).toEqual([]);
  });

  test('the wrong name, or no name, is refused and the row stays', async () => {
    expect(await errorOf(await call('POST', pathOf(), { name: 'Lisa' }))).toBe('type the name of the server, throwaway-47, to delete it');
    expect((await call('POST', pathOf(), {})).status).toBe(400);
    expect(removed).toEqual([]);
  });

  test('an id that is not an agent id is a 404, and an unknown method is a 405', async () => {
    expect((await call('GET', '/api/servers/nope/deletion')).status).toBe(404);
    expect((await call('DELETE', pathOf())).status).toBe(405);
    expect(removed).toEqual([]);
  });
});
