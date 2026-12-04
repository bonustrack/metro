import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deleteOrganization, fetchOperator, fetchOrganizationDeletion, fetchOrganizationUsage, restartAgentIn } from '../src/api/admin.js';
import { clearAccount, type Account } from '../src/auth/account.js';
import { configurePlatform, HOSTED_API, memoryKeyValue } from '../src/platform.js';
import { installTestAccount, TEST_ORGANIZATION } from './account-fixture.js';

const API = 'https://api.example';
const HOST = 'metro-abc123.tail1234.ts.net';
const realFetch = globalThis.fetch;

interface Sent {
  url: string;
  method: string;
  authorization: string | null;
}

let sent: Sent[] = [];
let bodies: unknown[] = [];

function answer(body: unknown, status = 200): void {
  globalThis.fetch = ((url: string, init: RequestInit = {}) => {
    sent.push({ url, method: init.method ?? 'GET', authorization: new Headers(init.headers).get('authorization') });
    bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : null);
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

let account: Account;

beforeEach(() => {
  configurePlatform({ apiBase: API, kv: memoryKeyValue() });
  sent = [];
  bodies = [];
  account = installTestAccount();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  clearAccount();
  configurePlatform({ kv: memoryKeyValue(), apiBase: HOSTED_API });
});

describe('the operator reading other organizations', () => {
  test('the resource readings of one organization come from metro.box with that organization signed in', async () => {
    answer({ servers: { emma0000001: { cpu: 12, memory: 48, disk: null }, bad: 'x' } });
    expect(await fetchOrganizationUsage(TEST_ORGANIZATION)).toEqual({ emma0000001: { cpu: 12, memory: 48, disk: null } });
    expect(sent).toEqual([{ url: `${API}/api/servers/usage`, method: 'GET', authorization: `Bearer ${account.accessToken}` }]);
  });

  test('a restart goes to the agent itself, and a refusal from the box is an error', async () => {
    answer({ ok: true });
    await restartAgentIn(TEST_ORGANIZATION, HOST);
    expect(sent).toEqual([{ url: `https://${HOST}/api/restart`, method: 'POST', authorization: `Bearer ${account.accessToken}` }]);
    answer({ error: 'admin only' }, 403);
    let refused = '';
    await restartAgentIn(TEST_ORGANIZATION, HOST).catch((err: unknown) => { refused = err instanceof Error ? err.message : ''; });
    expect(refused).toBe('admin only');
  });

  test('the api says who the operator is, whatever the email, and no answer means not the operator', async () => {
    answer({ userId: account.user.id, operator: false });
    expect(await fetchOperator()).toBe(false);
    expect(sent.at(-1)).toEqual({ url: `${API}/api/auth/me`, method: 'GET', authorization: `Bearer ${account.accessToken}` });
    answer({ userId: account.user.id, operator: true });
    expect(await fetchOperator()).toBe(true);
    answer({ userId: account.user.id });
    expect(await fetchOperator()).toBe(false);
  });
});

describe('the operator deleting an organization', () => {
  const ORG = 'org_01KGONE00000000000000000';

  test('the view is read from the admin api and anything unexpected in it is dropped', async () => {
    answer({
      organization: { id: ORG, slug: 'snapshot-labs', name: 'Snapshot Labs' },
      deletable: false,
      reason: 'Move or delete its agents first.',
      members: [{ email: 'ana@example.com', name: null, role: 'admin' }, 'x'],
      agents: [{ id: 'tonyagent01', name: 'Tony', kind: 'box' }, { name: 'no id' }],
      counts: { connectors: 2, chats: 'many', model_calls: 40 },
    });
    expect(await fetchOrganizationDeletion(ORG)).toEqual({
      organization: { id: ORG, slug: 'snapshot-labs', name: 'Snapshot Labs' },
      deletable: false,
      reason: 'Move or delete its agents first.',
      members: [{ email: 'ana@example.com', name: null, role: 'admin' }],
      agents: [{ id: 'tonyagent01', name: 'Tony', kind: 'box' }],
      counts: { connectors: 2, model_calls: 40 },
    });
    expect(sent).toEqual([{ url: `${API}/api/admin/organizations/${ORG}/deletion`, method: 'GET', authorization: `Bearer ${account.accessToken}` }]);
    answer({ deletable: true });
    let failed = '';
    await fetchOrganizationDeletion(ORG).catch((err: unknown) => { failed = err instanceof Error ? err.message : ''; });
    expect(failed).toBe('Metro returned an unexpected response.');
  });

  test('deleting repeats the slug, and a refusal is the api sentence', async () => {
    answer({ deleted: true });
    await deleteOrganization(ORG, 'snapshot-labs');
    expect(sent).toEqual([{ url: `${API}/api/admin/organizations/${ORG}/deletion`, method: 'POST', authorization: `Bearer ${account.accessToken}` }]);
    expect(bodies).toEqual([{ confirm: 'snapshot-labs' }]);
    answer({ error: 'Move or delete its agents first.' }, 409);
    let refused = '';
    await deleteOrganization(ORG, 'snapshot-labs').catch((err: unknown) => { refused = err instanceof Error ? err.message : ''; });
    expect(refused).toBe('Move or delete its agents first.');
  });
});
