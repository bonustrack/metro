import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleUpdateRequest, type UpdateApiDeps } from '../src/server/update.ts';
import { auth, type Who } from './identity-helper.ts';
import { serveApi, type Served } from './serve.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';

let dir = '';
let bin = '';
let restarts = 0;
let server: Served;
let base = '';

function fakeCli(script: string): void {
  writeFileSync(bin, script);
}

let working = false;

const deps: UpdateApiDeps = {
  restart: () => {
    restarts += 1;
  },
  busy: () => working,
  cliBin: () => bin,
  stepMs: 30,
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-update-'));
  bin = join(dir, 'cli.mjs');
  server = await serveApi((req, res) => handleUpdateRequest(req, res, deps));
  base = server.base;
});

afterAll(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  restarts = 0;
  working = false;
});

const call = async (method: string, token: Who | null): Promise<Response> =>
  fetch(`${base}/api/update`, { method, headers: token === null ? {} : { authorization: await auth(token) } });

describe('updating metro from the page', () => {
  test('the check reports the running, current and latest versions', async () => {
    fakeCli(`process.stdout.write(JSON.stringify({ current: '0.1.0-beta.51', latest: '0.1.0-beta.52', newer: true }) + '\\n');`);
    const res = await call('GET', OWNER);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ current: '0.1.0-beta.51', latest: '0.1.0-beta.52', newer: true });
    expect((await call('GET', null)).status).toBe(401);
    expect((await call('DELETE', OWNER)).status).toBe(405);
  });

  test('an update runs the CLI and asks the daemon to restart; nothing newer means no restart', async () => {
    fakeCli(`
      if (process.argv.includes('--check')) process.stdout.write(JSON.stringify({ current: '0.1.0-beta.51', latest: '0.1.0-beta.52', newer: true }) + '\\n');
      else process.stderr.write('metro is now 0.1.0-beta.52\\n');
    `);
    const res = await call('POST', OWNER);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: true, version: '0.1.0-beta.52', restarting: true });
    await new Promise((r) => setTimeout(r, 700));
    expect(restarts).toBe(1);
  });

  test('pressing Update checks again instead of trusting a cached "nothing newer"', async () => {
    fakeCli(`process.stdout.write(JSON.stringify({ current: '0.1.0-beta.52', latest: '0.1.0-beta.52', newer: false }) + '\\n');`);
    expect(await (await call('GET', OWNER)).json()).toMatchObject({ newer: false });
    fakeCli(`
      if (process.argv.includes('--check')) process.stdout.write(JSON.stringify({ current: '0.1.0-beta.52', latest: '0.1.0-beta.53', newer: true }) + '\\n');
      else process.stderr.write('metro is now 0.1.0-beta.53\\n');
    `);
    const res = await call('POST', OWNER);
    expect(await res.json()).toEqual({ updated: true, version: '0.1.0-beta.53', restarting: true });
    await new Promise((r) => setTimeout(r, 700));
    expect(restarts).toBe(1);
  });

  test('a failing CLI is a 502 carrying its words, and no restart', async () => {
    fakeCli(`
      if (process.argv.includes('--check')) process.stdout.write(JSON.stringify({ current: '0.1.0-beta.51', latest: '0.1.0-beta.53', newer: true }) + '\\n');
      else { process.stderr.write('npm said no\\n'); process.exit(1); }
    `);
    const res = await call('POST', OWNER);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain('npm said no');
    await new Promise((r) => setTimeout(r, 700));
    expect(restarts).toBe(0);
  });

  test('an update waits for what runs in the chats before it restarts, says so to a page that reads it later, then restarts once', async () => {
    fakeCli(`
      if (process.argv.includes('--check')) process.stdout.write(JSON.stringify({ current: '0.1.0-beta.51', latest: '0.1.0-beta.52', newer: true }) + '\\n');
      else process.stderr.write('metro is now 0.1.0-beta.52\\n');
    `);
    working = true;
    const res = await call('POST', OWNER);
    expect(await res.json()).toEqual({ updated: true, version: '0.1.0-beta.52', restarting: false, waiting: true });
    await call('POST', OWNER);
    await new Promise((r) => setTimeout(r, 120));
    expect(restarts).toBe(0);
    expect(await (await call('GET', OWNER)).json()).toMatchObject({ waiting: true });
    working = false;
    await new Promise((r) => setTimeout(r, 120));
    expect(restarts).toBe(1);
    expect(await (await call('GET', OWNER)).json()).toMatchObject({ waiting: false });
  });

  test('without a CLI path the daemon says it cannot update itself', async () => {
    const res = await fetch(`${base}/api/update`, { headers: { authorization: await auth(OWNER) } }).then(async (r) => {
      const local = await serveApi((req, out) => handleUpdateRequest(req, out, { ...deps, cliBin: () => '' }));
      const answer = await fetch(`${local.base}/api/update`, { headers: { authorization: await auth(OWNER) } });
      await local.close();
      return r.ok ? answer : answer;
    });
    expect(res.status).toBe(400);
  });
});
