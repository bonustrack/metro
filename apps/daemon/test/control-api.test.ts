import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { handleControlRequest, type ControlApiDeps } from '../src/server/control.ts';
import { auth, type Who } from './identity-helper.ts';
import { serveApi, type Served } from './serve.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';

let server: Served;
let base = '';
let stops = 0;
let restarts = 0;
let served = true;

const deps: ControlApiDeps = {
  restart: () => {
    restarts += 1;
  },
  stop: () => {
    stops += 1;
  },
  served: () => served,
};

beforeAll(async () => {
  server = await serveApi((req, res) => handleControlRequest(req, res, deps));
  base = server.base;
});

afterAll(async () => {
  await server.close();
});

beforeEach(() => {
  stops = 0;
  restarts = 0;
  served = true;
});

const call = async (method: string, path: string, who: Who | null): Promise<Response> =>
  fetch(`${base}${path}`, {
    method,
    headers: who === null ? {} : { authorization: await auth(who) },
  });

const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 800));

describe('stopping and restarting the daemon from the page', () => {
  test('stop answers first and parks the daemon just after', async () => {
    const res = await call('POST', '/api/stop', OWNER);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopping: true });
    expect(stops).toBe(0);
    await settled();
    expect(stops).toBe(1);
    expect(restarts).toBe(0);
  });

  test('restart the same way', async () => {
    const res = await call('POST', '/api/restart', OWNER);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ restarting: true });
    await settled();
    expect(restarts).toBe(1);
    expect(stops).toBe(0);
  });

  test('only signed, only POST', async () => {
    expect((await call('POST', '/api/stop', null)).status).toBe(401);
    expect((await call('GET', '/api/stop', OWNER)).status).toBe(405);
    expect((await call('OPTIONS', '/api/stop', null)).status).toBe(204);
    expect((await call('POST', '/api/stopping', OWNER)).status).toBe(404);
    await settled();
    expect(stops + restarts).toBe(0);
  });

  test('a daemon nobody would bring back refuses with 400', async () => {
    served = false;
    const res = await call('POST', '/api/stop', OWNER);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/not started by metro serve/);
    await settled();
    expect(stops).toBe(0);
  });
});
