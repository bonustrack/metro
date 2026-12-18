import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { hostname } from 'node:os';
import { handleMachineRequest, machineInfo } from '../src/server/machine.js';
import { keepEnv } from './env.ts';
import { auth } from './identity-helper.ts';
import { serveApi, type Served } from './serve.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
let server: Served;
let base = '';
const restoreEnv = keepEnv('METRO_RUNTIME_STORE', 'METRO_PUBLIC_URL');

beforeAll(async () => {
  process.env.METRO_RUNTIME_STORE = '/home/u/.metro/runtime';
  process.env.METRO_PUBLIC_URL = 'https://metro-abc123.agents.metro.box/';
  server = await serveApi((req, res) => handleMachineRequest(req, res, { startedAt: '2026-09-05T20:00:00.000Z' }));
  base = server.base;
});

afterAll(async () => {
  await server.close();
  restoreEnv();
});

describe('what a daemon says about its machine', () => {
  test('the owner reads the version, the public address, the port, the machine and the paths', async () => {
    const res = await fetch(`${base}/api/server`, { headers: { authorization: await auth(OWNER) } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      hostname: hostname(),
      platform: process.platform,
      arch: process.arch,
      publicUrl: 'https://metro-abc123.agents.metro.box',
      startedAt: '2026-09-05T20:00:00.000Z',
      runtimeStore: '/home/u/.metro/runtime',
    });
    expect(typeof body.version).toBe('string');
    expect(typeof body.port).toBe('number');
    expect(typeof body.uptimeSeconds).toBe('number');
    expect(typeof body.agentsDir).toBe('string');
    expect(typeof body.claudeDir).toBe('string');
    expect((await machineInfo()).uptimeSeconds).toBeGreaterThanOrEqual(0);
    const disk = body.disk as { path: string; totalBytes: number; freeBytes: number };
    expect(disk.totalBytes).toBeGreaterThan(0);
    expect(disk.freeBytes).toBeLessThanOrEqual(disk.totalBytes);
    expect(typeof disk.path).toBe('string');
  });

  test('no signature is 401, a wrong method 405, preflight passes', async () => {
    expect((await fetch(`${base}/api/server`)).status).toBe(401);
    expect((await fetch(`${base}/api/server`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${base}/api/server`, { method: 'OPTIONS' })).status).toBe(204);
  });
});
