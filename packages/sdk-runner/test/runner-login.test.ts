import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agyBin, agyEnv } from '../src/agy-env.ts';
import { AgyLogin } from '../src/agy-login.ts';
import { startRunnerService, type RunnerService } from '../src/runner-service.ts';

const KEY = 'mrk_runner_login_test_key_00000000000000000000';
const PORT = 10000 + Math.floor(Math.random() * 19000);
const BASE = `http://127.0.0.1:${String(PORT)}`;
const DIR = mkdtempSync(join(tmpdir(), 'metro-runner-login-'));
const FAKE = join(DIR, 'agy');
const MARKER = join(DIR, 'signed-in');
const AUTH = { authorization: `Bearer ${KEY}` };

const FAKE_AGY = `#!/bin/sh
dir="$FAKE_AGY_DIR"
case "$*" in
  "login --status")
    [ -f "$dir/signed-in" ] && exit 0
    exit 1 ;;
  "login --no-browser")
    printf '%s\\n%s\\n%s\\n' "$HTTPS_PROXY" "$NO_PROXY" "\${HTTP_PROXY:-none} \${http_proxy:-none}" > "$dir/env"
    echo "Open this URL in a browser to sign in with Google:"
    echo "  https://accounts.google.com/o/oauth2/auth?client_id=fake&state=$$"
    echo "Paste the authorization code (or full callback URL) and press Enter:"
    read code
    if [ "$code" = "good-code" ]; then touch "$dir/signed-in"; exit 0; fi
    echo "Error: Google refused the code $code" >&2
    exit 1 ;;
  "logout")
    rm -f "$dir/signed-in"
    exit 0 ;;
esac
echo "agy: unknown command $*" >&2
exit 2
`;

let service: RunnerService;
let login: AgyLogin;

beforeAll(() => {
  writeFileSync(FAKE, FAKE_AGY);
  chmodSync(FAKE, 0o755);
  const env = { ...process.env, HOME: DIR, METRO_AGY_BIN: FAKE, METRO_RUNNER_DAEMON: 'http://10.250.0.2:8420', FAKE_AGY_DIR: DIR, HTTP_PROXY: 'http://old:1', http_proxy: 'http://old:2' };
  login = new AgyLogin(env, KEY);
  service = startRunnerService({
    port: PORT,
    hostname: '127.0.0.1',
    key: KEY,
    start: () => { throw new Error('no chat in this test'); },
    signal: () => undefined,
    transcripts: DIR,
    login,
  });
});

beforeEach(() => {
  login.stop();
  rmSync(MARKER, { force: true });
});

afterAll(async () => {
  await service.stop();
  rmSync(DIR, { recursive: true, force: true });
});

function call(method: string, path: string, body?: unknown, headers: Record<string, string> = AUTH): Promise<Response> {
  const text = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  return fetch(`${BASE}${path}`, { method, headers: { ...headers, ...(text === null ? {} : { 'content-type': 'application/json' }) }, ...(text === null ? {} : { body: text }) });
}

async function answer(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await call(method, path, body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const pidOf = (url: unknown): number => Number(new URL(String(url)).searchParams.get('state'));

describe('agy environment', () => {
  test('keeps the home, sends HTTPS through the daemon with the runner key, and drops every other proxy setting', () => {
    const env = agyEnv({ HOME: '/home/runner', PATH: '/bin', METRO_RUNNER_DAEMON: 'http://10.250.0.2:8420', HTTP_PROXY: 'a', http_proxy: 'b', https_proxy: 'c', no_proxy: 'd' }, 'mrk_a/b@c:d');
    expect(env).toEqual({
      HOME: '/home/runner',
      PATH: '/bin',
      METRO_RUNNER_DAEMON: 'http://10.250.0.2:8420',
      HTTPS_PROXY: 'http://runner:mrk_a%2Fb%40c%3Ad@10.250.0.2:8422',
      NO_PROXY: '10.250.0.2,127.0.0.1,localhost',
    });
    expect(() => agyEnv({ HOME: '/home/runner' }, KEY)).toThrow('METRO_RUNNER_DAEMON');
    expect(agyBin({})).toBe('agy');
    expect(agyBin({ METRO_AGY_BIN: '  ' })).toBe('agy');
    expect(agyBin({ METRO_AGY_BIN: '/opt/agy/bin/agy' })).toBe('/opt/agy/bin/agy');
  });
});

describe('the Google sign-in of the runner', () => {
  test('refuses every sign-in route without the runner key, before reading anything', async () => {
    for (const headers of [{}, { authorization: 'Bearer mrk_wrong' }, { authorization: KEY }]) {
      expect((await call('GET', '/login', undefined, headers)).status).toBe(401);
      expect((await call('POST', '/login', undefined, headers)).status).toBe(401);
      expect((await call('DELETE', '/login', undefined, headers)).status).toBe(401);
      expect((await call('POST', '/login/code', 'not json', headers)).status).toBe(401);
    }
    expect(existsSync(join(DIR, 'env'))).toBe(false);
    expect((await call('PUT', '/login')).status).toBe(405);
  });

  test('starts agy with the proxy, answers the Google address, then signs in with the code', async () => {
    expect(await answer('GET', '/login')).toEqual({ status: 200, body: { signedIn: false, waiting: false } });
    const started = await answer('POST', '/login');
    expect(started.status).toBe(200);
    expect(String(started.body.url)).toStartWith('https://accounts.google.com/o/oauth2/auth?client_id=fake&state=');
    expect(Object.keys(started.body)).toEqual(['url']);
    expect(readFileSync(join(DIR, 'env'), 'utf8')).toBe(`http://runner:${KEY}@10.250.0.2:8422\n10.250.0.2,127.0.0.1,localhost\nnone none\n`);
    expect(await answer('GET', '/login')).toEqual({ status: 200, body: { signedIn: false, waiting: true } });
    expect(await answer('POST', '/login/code', { code: 'good-code' })).toEqual({ status: 200, body: { signedIn: true } });
    expect(await answer('GET', '/login')).toEqual({ status: 200, body: { signedIn: true, waiting: false } });
  });

  test('refuses a malformed code with 400, a code with nothing waiting with 409, and never answers the code back', async () => {
    expect(await answer('POST', '/login/code', { code: 'good-code' })).toEqual({ status: 409, body: { error: 'no Google sign-in waits for a code; start a new one' } });
    expect((await answer('POST', '/login')).status).toBe(200);
    for (const bad of [{ code: '' }, { code: 'a\nb' }, { code: 'a\u0000b' }, { code: 'x'.repeat(2049) }, { code: 42 }, {}, 'not json'])
      expect((await answer('POST', '/login/code', bad)).status).toBe(400);
    expect((await answer('GET', '/login')).body.waiting).toBe(true);
    const refused = await answer('POST', '/login/code', { code: 'bad-code-4f9a2' });
    expect(refused.status).toBe(502);
    expect(refused.body.error).toBe('agy refused the sign-in: Error: Google refused the code [code]');
    expect(await answer('GET', '/login')).toEqual({ status: 200, body: { signedIn: false, waiting: false } });
    expect((await answer('POST', '/login/code', { code: 'good-code' })).status).toBe(409);
  });

  test('a second start replaces the first sign-in, and the code goes to the second', async () => {
    const first = await answer('POST', '/login');
    const second = await answer('POST', '/login');
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const [one, two] = [pidOf(first.body.url), pidOf(second.body.url)];
    expect(one).not.toBe(two);
    await until(() => !alive(one), 'the first sign-in to stop');
    expect(alive(two)).toBe(true);
    expect(await answer('POST', '/login/code', { code: 'good-code' })).toEqual({ status: 200, body: { signedIn: true } });
  });

  test('signs out, and a sign-out also stops a sign-in that waits', async () => {
    writeFileSync(MARKER, '');
    expect((await answer('GET', '/login')).body.signedIn).toBe(true);
    const started = await answer('POST', '/login');
    expect(await answer('DELETE', '/login')).toEqual({ status: 200, body: { signedIn: false } });
    expect(existsSync(MARKER)).toBe(false);
    await until(() => !alive(pidOf(started.body.url)), 'the waiting sign-in to stop');
    expect(await answer('GET', '/login')).toEqual({ status: 200, body: { signedIn: false, waiting: false } });
  });
});
