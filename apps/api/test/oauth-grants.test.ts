import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { AGENT_TOKENS_MAX, createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { eq } from 'drizzle-orm';
import { GATEWAY_ONLY, GRANT_REQUEST_MS, openGrant, type RequestedScopes } from '@metro-labs/connectors/db/oauth-grants';
import { oauthGrants } from '@metro-labs/connectors/db/schema';
import { handleOauthGrantsRequest } from '../src/agents/oauth-grants-api.ts';
import { auth, request, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, testDb, type TestDb } from './pglite-db.ts';

const REMOTE = 'remote00001';
const THEIRS = 'remote00002';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const NOW = Date.parse('2026-11-04T09:00:00.000Z');

let held: TestDb;
let server: Server;
let base = '';
let now = NOW;

async function call(path: string, init: { method?: string; body?: unknown; who?: string; role?: 'admin' | 'member' } = {}): Promise<Response> {
  return request(`${base}${path}`, init.method ?? 'GET', await auth(init.who ?? TEST_OWNER, init.role ?? 'admin'), init.body);
}

const grant = (requested: RequestedScopes | null = null): Promise<string> => openGrant(held.db, { clientId: 'mc1.test.sig', clientName: 'Claude', redirectUri: REDIRECT, codeChallenge: 'c'.repeat(43), state: 'st-1', requested }, now);

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  ({ server, base } = await serve((req, res) => handleOauthGrantsRequest(req, res, { keys, db: () => held.db, now: () => now })));
}, PGLITE_START_MS);

beforeEach(async () => {
  now = NOW;
  await held.reset();
  await addRemoteAgent(held.db, REMOTE, TEST_OWNER, 'Laptop');
  await addRemoteAgent(held.db, THEIRS, TEST_STRANGER, 'Theirs');
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await held.close();
});

describe('reading a grant', () => {
  test('a signed-in member sees the app and where it returns, never the code or state', async () => {
    const id = await grant();
    const res = await call(`/api/oauth/grants/${id}`, { role: 'member' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { grant: Record<string, unknown> };
    expect(body.grant).toEqual({ id, client: 'Claude', returnTo: 'claude.ai', expiresAt: NOW + GRANT_REQUEST_MS, requested: null });
  });

  test('an expired or unknown grant is 404, and no session is 401', async () => {
    const id = await grant();
    now += GRANT_REQUEST_MS;
    expect((await call(`/api/oauth/grants/${id}`)).status).toBe(404);
    expect((await call('/api/oauth/grants/nope')).status).toBe(404);
    expect((await fetch(`${base}/api/oauth/grants/${id}`)).status).toBe(401);
  });
});

describe('answering a grant', () => {
  test('an admin allows it for one of the organization agents and gets the return address with a code', async () => {
    const id = await grant();
    const res = await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE } });
    expect(res.status).toBe(200);
    const back = new URL(((await res.json()) as { redirect: string }).redirect);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('code')?.startsWith('mcc_')).toBe(true);
    expect(back.searchParams.get('state')).toBe('st-1');
    expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE } })).status).toBe(404);
  });

  test('the grant records the scopes the admin chose: connectors always, memory only when asked', async () => {
    const scopesOf = async (id: string): Promise<string[] | null | undefined> => (await held.db.select({ scopes: oauthGrants.scopes }).from(oauthGrants).where(eq(oauthGrants.id, id)))[0]?.scopes;
    for (const [asked, kept] of [[undefined, ['connectors']], [[], ['connectors']], [['memory'], ['connectors', 'memory']], [['memory', 'connectors', 'memory'], ['connectors', 'memory']]] as const) {
      const id = await grant();
      const res = await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE, ...(asked === undefined ? {} : { scopes: asked }) } });
      expect(res.status).toBe(200);
      expect(await scopesOf(id)).toEqual([...kept]);
    }
    for (const scopes of [['gateway'], 'memory', [7]]) {
      const id = await grant();
      expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE, scopes } })).status).toBe(400);
      expect((await call(`/api/oauth/grants/${id}`)).status).toBe(200);
    }
  });

  test('a member cannot allow, another organization agent is unknown, and a full agent is refused', async () => {
    const id = await grant();
    expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', role: 'member', body: { decision: 'allow', agent: REMOTE } })).status).toBe(403);
    expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: THEIRS } })).status).toBe(404);
    for (let i = 0; i < AGENT_TOKENS_MAX; i += 1) await createAgentToken(held.db, { owner: TEST_OWNER, agent: REMOTE, label: `key ${String(i)}`, createdBy: 'user_01TEST', now });
    expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE } })).status).toBe(409);
    expect((await call(`/api/oauth/grants/${id}`)).status).toBe(200);
  });

  test('anyone signed in may decline, which sends access_denied back and closes the grant', async () => {
    const id = await grant();
    const res = await call(`/api/oauth/grants/${id}`, { method: 'POST', role: 'member', body: { decision: 'deny' } });
    const back = new URL(((await res.json()) as { redirect: string }).redirect);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect((await call(`/api/oauth/grants/${id}`)).status).toBe(404);
  });
});

describe('an app that asked only for AI models', () => {
  const stored = async (id: string) => (await held.db.select({ scopes: oauthGrants.scopes, codeHash: oauthGrants.codeHash }).from(oauthGrants).where(eq(oauthGrants.id, id)))[0];

  test('the page is told, so it can say so', async () => {
    const id = await grant(GATEWAY_ONLY);
    const body = (await (await call(`/api/oauth/grants/${id}`)).json()) as { grant: Record<string, unknown> };
    expect(body.grant.requested).toEqual(['gateway']);
  });

  test('an admin allows it for an agent with the gateway scope alone; anything else is refused and leaves it open', async () => {
    const id = await grant(GATEWAY_ONLY);
    for (const scopes of [undefined, [], ['connectors'], ['connectors', 'memory'], ['gateway', 'connectors'], ['gateway', 'admin']]) {
      const res = await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE, ...(scopes === undefined ? {} : { scopes }) } });
      expect(res.status).toBe(400);
      expect(await stored(id)).toEqual({ scopes: null, codeHash: null });
    }
    expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', role: 'member', body: { decision: 'allow', agent: REMOTE, scopes: ['gateway'] } })).status).toBe(403);
    expect((await call(`/api/oauth/grants/${id}`, { method: 'POST', body: { decision: 'allow', agent: REMOTE, scopes: ['gateway'] } })).status).toBe(200);
    expect((await stored(id))?.scopes).toEqual(['gateway']);
  });
});
