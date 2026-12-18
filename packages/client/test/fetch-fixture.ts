import { afterAll, afterEach, beforeAll } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import { installTestAccount } from './account-fixture.js';

interface Seen {
  url: string;
  method: string | undefined;
  body: unknown;
}

export const calls: Seen[] = [];

export const urls = (): string[] => calls.map((one) => one.url);

export function serve(body: unknown, status = 200): void {
  calls.length = 0;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const raw = init?.body;
    calls.push({ url, method: init?.method, body: typeof raw === 'string' ? JSON.parse(raw) : raw });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

export function signedIn(claims: Record<string, unknown> = {}): void {
  const realFetch = globalThis.fetch;
  beforeAll(() => {
    configurePlatform({ kv: memoryKeyValue() });
    installTestAccount(claims);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  afterAll(() => {
    clearAccount();
  });
}
