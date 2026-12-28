import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { approveGrant, pendingGrant, type GrantHolder } from '@metro-labs/connectors/db/oauth-grants';
import { memberships } from '@metro-labs/connectors/db/member-schema';
import { itemGrants } from '@metro-labs/connectors/db/role-schema';
import { agents, agentTokens, memberTokens } from '@metro-labs/connectors/db/schema';
import { APP_URL, HOST, OWNER, PGLITE_START_MS, rpc, startApp, testDb, type TestApp, type TestDb } from './helpers.ts';
import { BOSS, grant, PLAIN, SEATS, seedPeople, toEveryone } from './member-fixture.ts';

const AGENT = 'agent000001';
const REDIRECT = 'heartbeat:///metro';
const GATEWAY = 'https://gateway.metro.box';
const MCP = `https://${HOST}/mcp`;
const NOW = Date.parse('2026-12-28T09:00:00.000Z');
const NOT_SHARED = 'The gateway is not shared with you. An admin can allow it.';

let held: TestDb;
let app: TestApp;

const seat = (user: string): GrantHolder => ({ membership: SEATS[user] ?? '' });

interface SignIn {
  client: string;
  verifier: string;
  location: string;
}

async function start(extra: Record<string, string>): Promise<SignIn> {
  const registered = await fetch(`${app.base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Heartbeat', redirect_uris: [REDIRECT] }) });
  const client = ((await registered.json()) as { client_id: string }).client_id;
  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'st-1', ...extra });
  const res = await fetch(`${app.base}/oauth/authorize?${params.toString()}`, { redirect: 'manual' });
  return { client, verifier, location: res.headers.get('location') ?? '' };
}

const grantOf = ({ location }: SignIn): string => {
  expect(location.startsWith(`${APP_URL}/#/connect/`)).toBe(true);
  return location.slice(`${APP_URL}/#/connect/`.length);
};

const errorOf = ({ location }: SignIn): string | null => {
  expect(location.startsWith(REDIRECT)).toBe(true);
  expect(new URL(location).searchParams.get('state')).toBe('st-1');
  return new URL(location).searchParams.get('error');
};

async function allowed(signIn: SignIn, holder: GrantHolder): Promise<string> {
  const redirect = await approveGrant(held.db, { id: grantOf(signIn), owner: OWNER, by: BOSS, now: NOW, scopes: ['gateway'], ...holder });
  return new URL(redirect).searchParams.get('code') ?? '';
}

async function exchange(signIn: SignIn, code: string, extra: Record<string, string> = {}): Promise<{ status: number; body: Record<string, string> }> {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, client_id: signIn.client, redirect_uri: REDIRECT, code_verifier: signIn.verifier, ...extra });
  const res = await fetch(`${app.base}/oauth/token`, { method: 'POST', body });
  return { status: res.status, body: (await res.json()) as Record<string, string> };
}

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.db.insert(agents).values({ id: AGENT, owner: OWNER, kind: 'remote', host: null, name: 'Laptop', addedAt: '2026-12-28T00:00:00.000Z', slug: AGENT });
  await seedPeople(held.db);
  app = await startApp(held.db, fetch, { now: () => NOW });
});

afterEach(async () => { await app.close(); });
afterAll(async () => { await held.close(); });

describe('what an app may ask for', () => {
  test('gateway is kept with the sign-in, with its own resource or none, and unknown scopes beside it are left out', async () => {
    const extras: Record<string, string>[] = [{ scope: 'gateway' }, { scope: 'gateway', resource: GATEWAY }, { scope: 'offline_access gateway', resource: `${GATEWAY}/` }];
    for (const extra of extras) expect((await pendingGrant(held.db, grantOf(await start(extra)), NOW))?.requested).toEqual(['gateway']);
  });

  test('no scope, the scopes of today and unknown ones open the same sign-in as before', async () => {
    const extras: Record<string, string>[] = [{}, { scope: '' }, { scope: 'connectors' }, { scope: 'connectors memory', resource: MCP }, { scope: 'openid offline_access' }, { scope: 'gateways' }];
    for (const extra of extras) expect((await pendingGrant(held.db, grantOf(await start(extra)), NOW))?.requested).toBeNull();
  });

  test('gateway never comes with connectors or memory, nor for mcp.metro.box, and the others never for the gateway', async () => {
    for (const scope of ['gateway connectors', 'memory gateway', 'connectors memory gateway']) expect(errorOf(await start({ scope }))).toBe('invalid_scope');
    expect(errorOf(await start({ scope: 'gateway', resource: MCP }))).toBe('invalid_target');
    expect(errorOf(await start({ resource: GATEWAY }))).toBe('invalid_target');
  });

  test('gateway is not advertised, because MCP clients ask for every scope they read', async () => {
    for (const path of ['oauth-protected-resource', 'oauth-protected-resource/mcp', 'oauth-authorization-server'])
      expect(((await (await fetch(`${app.base}/.well-known/${path}`)).json()) as { scopes_supported: string[] }).scopes_supported).toEqual(['connectors', 'memory']);
  });
});

describe('the key of an app that asked for AI models', () => {
  test('a member with the gateway gets a key for the gateway alone, which mcp.metro.box refuses', async () => {
    await grant(held.db, { gateway: true }, toEveryone);
    const signIn = await start({ scope: 'gateway', resource: GATEWAY });
    const answer = await exchange(signIn, await allowed(signIn, seat(PLAIN)), { resource: GATEWAY });
    expect(answer).toMatchObject({ status: 200, body: { token_type: 'Bearer', scope: 'gateway' } });
    expect(await held.db.select({ membership: memberTokens.membership, label: memberTokens.label, scopes: memberTokens.scopes }).from(memberTokens)).toEqual([{ membership: SEATS[PLAIN] ?? '', label: 'Heartbeat', scopes: ['gateway'] }]);
    expect((await rpc(app, answer.body.access_token ?? '', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
  });

  test('an admin and an agent need no grant', async () => {
    const own = await start({ scope: 'gateway' });
    expect((await exchange(own, await allowed(own, seat(BOSS)))).body.scope).toBe('gateway');
    const agent = await start({ scope: 'gateway' });
    expect((await exchange(agent, await allowed(agent, { agent: AGENT }))).body.scope).toBe('gateway');
    expect((await held.db.select({ scopes: agentTokens.scopes }).from(agentTokens)).map((row) => row.scopes)).toEqual([['gateway']]);
  });

  test('a member without the gateway cannot allow it, and one who loses it before the exchange gets no key', async () => {
    const signIn = await start({ scope: 'gateway' });
    await expect(allowed(signIn, seat(PLAIN))).rejects.toThrow(NOT_SHARED);
    await grant(held.db, { gateway: true }, toEveryone);
    const code = await allowed(signIn, seat(PLAIN));
    await held.db.delete(itemGrants);
    expect(await exchange(signIn, code)).toEqual({ status: 400, body: { error: 'invalid_grant', error_description: NOT_SHARED } });
    expect(await held.db.$count(memberTokens)).toBe(0);
  });

  test('an admin who becomes a member before the exchange gets no key either', async () => {
    const signIn = await start({ scope: 'gateway' });
    const code = await allowed(signIn, seat(BOSS));
    await held.db.update(memberships).set({ role: 'member' }).where(eq(memberships.id, SEATS[BOSS] ?? ''));
    expect((await exchange(signIn, code)).body.error_description).toBe(NOT_SHARED);
  });

  test('what the page sends cannot widen or change what the app asked for', async () => {
    const id = grantOf(await start({ scope: 'gateway' }));
    for (const scopes of [['connectors'], ['connectors', 'memory'], ['gateway', 'connectors'], []] as const) await expect(approveGrant(held.db, { id, owner: OWNER, agent: AGENT, by: BOSS, now: NOW, scopes })).rejects.toThrow('asked only to use');
    const plain = grantOf(await start({}));
    await expect(approveGrant(held.db, { id: plain, owner: OWNER, agent: AGENT, by: BOSS, now: NOW, scopes: ['gateway'] })).rejects.toThrow('did not ask');
  });

  test('its code is only good for the gateway resource', async () => {
    const signIn = await start({ scope: 'gateway' });
    expect(await exchange(signIn, await allowed(signIn, seat(BOSS)), { resource: MCP })).toMatchObject({ status: 400, body: { error: 'invalid_target' } });
    expect(await held.db.$count(memberTokens)).toBe(0);
  });
});
