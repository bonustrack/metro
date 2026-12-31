import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { bootDaemon, type Daemon } from './http-harness.ts';
import { auth, bearer, forged } from './identity-helper.ts';

const OWNER = 'ada@lovelace.dev';

let daemon: Daemon;

const call = (path: string, init: RequestInit = {}): Promise<Response> => fetch(`${daemon.base}/api/agents${path}`, init);

beforeAll(async () => {
  daemon = await bootDaemon({ agentApi: { listAgents: () => [{ id: 'agent000001', name: 'ada-bot' }] } }, { monitor: true });
});

afterAll(async () => {
  await daemon.close();
});

describe('/api/agents', () => {
  test('refuses no token, a forged one, one with no organization and one in the query', async () => {
    expect((await call('')).status).toBe(401);
    expect((await call('', { headers: { authorization: await forged(OWNER) } })).status).toBe(401);
    expect((await call('', { headers: { authorization: await bearer({ org_id: undefined }) } })).status).toBe(401);
    expect((await call(`?token=${encodeURIComponent(await auth(OWNER))}`)).status).toBe(401);
  });

  test('lists the one agent, never its key, whatever an older page still asks for', async () => {
    const headers = { authorization: await auth(OWNER) };
    for (const query of ['', '?accounts=1', '?project=localdaemon']) {
      const res = await call(query, { headers });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ agents: [{ id: 'agent000001', name: 'ada-bot' }] });
    }
  });

  test('OPTIONS is 204, another method 405, and the removed channel, bundle and restore routes are 404 even for an old page', async () => {
    const headers = { authorization: await auth(OWNER) };
    expect((await call('', { method: 'OPTIONS' })).status).toBe(204);
    expect((await call('', { method: 'POST', headers })).status).toBe(405);
    for (const [method, path] of [['DELETE', '/agent000001'], ['GET', '/agent000001/accounts'], ['PUT', '/agent000001/accounts/telegram-bot/tb1/allowlist'], ['GET', '/agent000001/bundle'], ['POST', '/restore']] as const)
      expect([path, (await call(path, { method, headers })).status]).toEqual([path, 404]);
  });
});
