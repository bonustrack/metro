import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { setCurrentServer } from '../src/auth/daemon.js';
import { HttpError } from '../src/api/client.js';
import { fetchRunnerLogin, finishRunnerLogin, signOutRunner, startRunnerLogin } from '../src/api/runner-login.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import { installTestAccount } from './account-fixture.js';

const realFetch = globalThis.fetch;
const LOGIN = 'https://agent.example/api/runner/login';
const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=agy&code_challenge=x';

interface Seen {
  url: string;
  method: string;
  authorization: string | null;
  body: unknown;
}

let seen: Seen[] = [];

function serve(body: unknown, status = 200): void {
  seen = [];
  globalThis.fetch = ((url: string, init: RequestInit = {}) => {
    const raw = init.body;
    seen.push({ url, method: init.method ?? 'GET', authorization: new Headers(init.headers).get('authorization'), body: typeof raw === 'string' ? JSON.parse(raw) : null });
    return Promise.resolve(Response.json(body, { status }));
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  installTestAccount();
  setCurrentServer({ id: 'central0001', host: 'agent.example' });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  clearAccount();
  setCurrentServer(null);
});

describe("the runner's Google sign-in on the box", () => {
  test('the status is read from the box with the bearer, and a missing waiting reads as no', async () => {
    serve({ signedIn: true, waiting: false });
    expect(await fetchRunnerLogin()).toEqual({ signedIn: true, waiting: false });
    expect(seen.map((one) => [one.url, one.method])).toEqual([[LOGIN, 'GET']]);
    expect(seen[0]?.authorization?.startsWith('Bearer ')).toBe(true);
    serve({ signedIn: false });
    expect(await fetchRunnerLogin()).toEqual({ signedIn: false, waiting: false });
    serve({ nope: 1 });
    await expect(fetchRunnerLogin()).rejects.toThrow('unexpected');
  });

  test('an agent with no runner answers 409, kept as an HttpError the page can tell apart', async () => {
    serve({ error: 'This agent has no runner.' }, 409);
    const err: unknown = await fetchRunnerLogin().catch((e: unknown) => e);
    expect(err instanceof HttpError ? err.status : null).toBe(409);
  });

  test('starting answers only a Google sign-in address', async () => {
    serve({ url: GOOGLE });
    expect(await startRunnerLogin()).toBe(GOOGLE);
    expect(seen.map((one) => [one.url, one.method])).toEqual([[LOGIN, 'POST']]);
    for (const url of ['https://accounts.google.com.evil.example/x', 'http://accounts.google.com/x', 'https://evil.example/?https://accounts.google.com/', 'https://accounts.google.com/x y', '', 42]) {
      serve({ url });
      await expect(startRunnerLogin()).rejects.toThrow('Google sign-in address');
    }
  });

  test('the code goes in the body only, trimmed, never in the address', async () => {
    serve({ signedIn: true });
    expect(await finishRunnerLogin('  4/0Ab-code_1  ')).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(`${LOGIN}/code`);
    expect(seen[0]?.method).toBe('POST');
    expect(seen[0]?.body).toEqual({ code: '4/0Ab-code_1' });
    serve({ signedIn: false });
    expect(await finishRunnerLogin('4/0Ab-code_1')).toBe(false);
  });

  test('a refused code keeps its status for the page: 400, 409 and 502', async () => {
    for (const status of [400, 409, 502]) {
      serve({ error: 'agy refused the code' }, status);
      const err: unknown = await finishRunnerLogin('bad').catch((e: unknown) => e);
      expect(err instanceof HttpError ? [err.status, err.message] : null).toEqual([status, 'agy refused the code']);
    }
  });

  test('signing out is a DELETE on the same address', async () => {
    serve({ signedIn: false });
    await signOutRunner();
    expect(seen.map((one) => [one.url, one.method])).toEqual([[LOGIN, 'DELETE']]);
  });
});
