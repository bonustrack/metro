import { afterEach, beforeEach, expect, test } from 'bun:test';
import { checkConnection, isOnline, watchConnection, whenOnline } from '../src/api/connection.js';
import { probeServer } from '../src/api/servers.js';

const realFetch = globalThis.fetch;
let device = true;
let agent = true;
let stop = (): void => undefined;

const settled = (promise: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);

beforeEach(() => {
  device = true;
  agent = true;
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    const up = device && (agent || !url.includes('agent.example'));
    return up ? Promise.resolve(Response.json({ ok: true, mode: 'local' })) : Promise.reject(new TypeError('Failed to fetch'));
  }) as typeof fetch;
});

afterEach(() => {
  stop();
  globalThis.fetch = realFetch;
});

test('an agent reads offline only while this device is connected', async () => {
  stop = watchConnection();
  agent = false;
  expect((await probeServer('agent.example')).state).toBe('offline');
  expect(isOnline()).toBe(true);
});

test('a device without a connection leaves the agent unread until it is back', async () => {
  stop = watchConnection();
  await checkConnection();
  device = false;
  const reading = probeServer('agent.example');
  expect(await settled(reading, 1_500)).toBe(false);
  expect(isOnline()).toBe(false);
  device = true;
  expect((await reading).state).not.toBe('offline');
  expect(isOnline()).toBe(true);
}, 10_000);

test('a request that fails while connected still fails', async () => {
  stop = watchConnection();
  await expect(whenOnline(() => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
});
