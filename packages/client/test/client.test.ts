import { afterAll, beforeAll } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { installTestAccount } from './account-fixture.js';
import { calls, serve } from './fetch-fixture.js';
import { afterEach, describe, expect, test } from 'bun:test';
import { fetchAgent, fetchSession, StoppedError, type AgentSummary } from '../src/api/client.js';

beforeAll(() => {
  installTestAccount();
});

afterAll(() => {
  clearAccount();
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const dashboard = (agents: unknown): Promise<AgentSummary | null> => {
  serve({ agents });
  return fetchAgent();
};

describe('the page names no project any more', () => {
  test('the agents list carries no project= and asks for no channels', async () => {
    await dashboard([]);
    expect(calls.map((call) => [call.method, new URL(call.url).pathname, new URL(call.url).search])).toEqual([['GET', '/api/agents', '']]);
  });
});

describe('the agent on the wire', () => {
  test('the page never keeps an agent key, even when an old daemon sends one', async () => {
    const agent = await dashboard([{ id: 'id000000001', name: 'ada-bot', owned: true, key: 'mk_fake' }]);
    expect(agent).toEqual({ id: 'id000000001', name: 'ada-bot' });
  });

  test('a malformed or missing agent never throws', async () => {
    expect(await dashboard([{ id: 7, key: 9 }, null, 7])).toEqual({ id: '', name: '' });
    expect(await dashboard([null])).toBeNull();
    expect(await dashboard('nope')).toBeNull();
    serve(null);
    await expect(fetchAgent()).rejects.toThrow('Metro returned an unexpected response.');
  });
});

describe('a box from before the channels were removed', () => {
  test('its channels are read past, so the page works with it and with one that sends the agent only', async () => {
    const agents = [{ id: 'id000000001', name: 'ada-bot' }];
    serve({ agents, accounts: { whatsapp: [{ id: 'wa000000001', enabled: true }] }, attachable: ['whatsapp'], unavailable: ['xmtp'], tools: { whatsapp: [] } });
    const older = await fetchAgent();
    expect(older).toEqual({ id: 'id000000001', name: 'ada-bot' });
    expect(await dashboard(agents)).toEqual(older);
  });
});

describe('a parked daemon', () => {
  test('answers 503 with stopped, which every page reads as one StoppedError', async () => {
    serve({ error: 'metro is stopped on this machine.', stopped: true }, 503);
    await expect(fetchSession()).rejects.toBeInstanceOf(StoppedError);
    serve({ error: 'busy' }, 503);
    const plain = await fetchSession().catch((err: unknown) => err);
    expect(plain).toBeInstanceOf(Error);
    expect(plain).not.toBeInstanceOf(StoppedError);
  });
});
