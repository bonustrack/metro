import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setBearerSessions } from '@metro-labs/http/api-http';
import { handleRunnerLoginRequest } from '../src/chat/runner-login-api.ts';
import { serve, serveApi, type Served } from './serve.ts';

const KEY = `mrk_${'r'.repeat(43)}`;
const DIR = mkdtempSync(join(tmpdir(), 'metro-runner-login-api-'));
const URL_FILE = join(DIR, 'metro-runner-url');

interface Seen {
  method: string;
  path: string;
  authorization: string;
  body: string;
}

const seen: Seen[] = [];
let reply = { status: 200, body: '{}' };
let key: string | null = KEY;
let urlFile = URL_FILE;
let runner: Served;
let api: Served;

beforeAll(async () => {
  setBearerSessions((req) => {
    const role = req.headers.authorization === 'Bearer admin' ? 'admin' : req.headers.authorization === 'Bearer member' ? 'member' : null;
    return Promise.resolve(role === null ? null : { subject: 'org_runner_login', role });
  });
  runner = await serve((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization ?? '', body: raw });
      res.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body);
    });
  });
  api = await serveApi((req, res) => handleRunnerLoginRequest(req, res, { key: () => key, urlFile }));
});

beforeEach(() => {
  seen.length = 0;
  key = KEY;
  urlFile = URL_FILE;
  writeFileSync(URL_FILE, `${runner.base}\n`);
  reply = { status: 200, body: '{}' };
});

afterAll(async () => {
  setBearerSessions(null);
  await api.close();
  await runner.close();
  rmSync(DIR, { recursive: true, force: true });
});

async function ask(method: string, path: string, who = 'admin', body?: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${api.base}${path}`, {
    method,
    headers: { authorization: `Bearer ${who}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text === '' ? null : JSON.parse(text) as unknown };
}

const ROUTES: [string, string][] = [['GET', '/api/runner/login'], ['POST', '/api/runner/login'], ['DELETE', '/api/runner/login'], ['POST', '/api/runner/login/code']];

describe('the runner sign-in routes of the daemon', () => {
  test('need an admin of the organization, and a refused call never reaches the runner', async () => {
    for (const [method, path] of ROUTES) {
      expect((await ask(method, path, 'nobody')).status).toBe(401);
      expect((await ask(method, path, 'member')).status).toBe(403);
    }
    expect((await ask('PUT', '/api/runner/login')).status).toBe(405);
    expect((await fetch(`${api.base}/api/runner/login`, { method: 'OPTIONS' })).status).toBe(204);
    expect(seen).toEqual([]);
  });

  test('answer 409 when the agent has no runner: no address file, a bad address or no runner key', async () => {
    const none = { status: 409, body: { error: 'this agent has no runner' } };
    urlFile = join(DIR, 'missing');
    for (const [method, path] of ROUTES) expect(await ask(method, path)).toEqual(none);
    urlFile = URL_FILE;
    writeFileSync(URL_FILE, 'ws://10.250.0.3:8421/chat\n');
    expect(await ask('GET', '/api/runner/login')).toEqual(none);
    writeFileSync(URL_FILE, `${runner.base}\n`);
    key = null;
    expect(await ask('POST', '/api/runner/login/code', 'admin', { code: 'abc' })).toEqual(none);
    expect(seen).toEqual([]);
  });

  test('answer 503 when the runner cannot be reached', async () => {
    const gone = await serve((_req, res) => { res.end(); });
    await gone.close();
    writeFileSync(URL_FILE, `${gone.base}\n`);
    for (const [method, path] of ROUTES) expect(await ask(method, path, 'admin', path.endsWith('/code') ? { code: 'abc' } : undefined)).toEqual({ status: 503, body: { error: 'the runner could not be reached' } });
  });

  test("pass the runner's status and body through, and show the runner key to the runner only", async () => {
    reply = { status: 200, body: '{"signedIn":false,"waiting":true}' };
    expect(await ask('GET', '/api/runner/login')).toEqual({ status: 200, body: { signedIn: false, waiting: true } });
    reply = { status: 200, body: '{"url":"https://accounts.google.com/o/oauth2/auth?state=x"}' };
    expect(await ask('POST', '/api/runner/login')).toEqual({ status: 200, body: { url: 'https://accounts.google.com/o/oauth2/auth?state=x' } });
    reply = { status: 200, body: '{"signedIn":true}' };
    expect(await ask('POST', '/api/runner/login/code', 'admin', { code: '4/0Ab-code', other: 'dropped' })).toEqual({ status: 200, body: { signedIn: true } });
    reply = { status: 200, body: '{"signedIn":false}' };
    expect(await ask('DELETE', '/api/runner/login')).toEqual({ status: 200, body: { signedIn: false } });
    expect(seen).toEqual([
      { method: 'GET', path: '/login', authorization: `Bearer ${KEY}`, body: '' },
      { method: 'POST', path: '/login', authorization: `Bearer ${KEY}`, body: '' },
      { method: 'POST', path: '/login/code', authorization: `Bearer ${KEY}`, body: '{"code":"4/0Ab-code"}' },
      { method: 'DELETE', path: '/login', authorization: `Bearer ${KEY}`, body: '' },
    ]);
    for (const [status, error] of [[400, 'code must be the code Google showed'], [409, 'no Google sign-in waits for a code; start a new one'], [502, 'agy refused the sign-in: invalid_grant']] as const) {
      reply = { status, body: JSON.stringify({ error }) };
      expect(await ask('POST', '/api/runner/login/code', 'admin', { code: 'abc' })).toEqual({ status, body: { error } });
    }
  });

  test('a runner that refuses the key, lacks the sign-in or answers no JSON is never passed on as is', async () => {
    reply = { status: 401, body: '{"error":"unauthorized"}' };
    expect(await ask('GET', '/api/runner/login')).toEqual({ status: 503, body: { error: "the runner refused this agent's runner key" } });
    reply = { status: 404, body: 'not found' };
    expect(await ask('GET', '/api/runner/login')).toEqual({ status: 409, body: { error: "this agent's runner has no Google sign-in yet; start it again on the newest runner image" } });
    reply = { status: 200, body: 'ok' };
    expect(await ask('GET', '/api/runner/login')).toEqual({ status: 503, body: { error: 'the runner gave an answer Metro cannot read' } });
    reply = { status: 500, body: 'boom' };
    expect(await ask('GET', '/api/runner/login')).toEqual({ status: 500, body: { error: 'the runner answered 500' } });
  });
});
