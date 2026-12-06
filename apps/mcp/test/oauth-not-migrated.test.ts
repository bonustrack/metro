import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { tokenHashOf } from '@metro-labs/connectors/db/agent-tokens';
import { agents, agentTokens } from '@metro-labs/connectors/db/schema';
import { APP_URL, OWNER, PGLITE_START_MS, startApp, testDb, type TestApp, type TestDb } from './helpers.ts';

const AGENT = 'agent000001';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const NOW = Date.parse('2026-12-06T09:00:00.000Z');

let held: TestDb;
let app: TestApp;

beforeAll(async () => {
  held = await testDb();
  await held.client.exec('ALTER TABLE "oauth_grants" DROP CONSTRAINT "oauth_grants_scopes_check"');
  await held.client.exec('ALTER TABLE "oauth_grants" DROP COLUMN "scopes"');
  await held.db.insert(agents).values({ id: AGENT, owner: OWNER, kind: 'remote', host: null, name: 'Laptop', addedAt: '2026-12-06T00:00:00.000Z', slug: AGENT });
  app = await startApp(held.db, fetch, { now: () => NOW });
}, PGLITE_START_MS);

afterAll(async () => {
  await app.close();
  await held.close();
});

const post = (path: string, type: string, body: string): Promise<Response> => fetch(`${app.base}${path}`, { method: 'POST', headers: { 'content-type': type }, body });

describe('mcp.metro.box started before api.metro.box added the grant scopes', () => {
  test('still opens a sign-in and turns its code into a key for connectors', async () => {
    const client = ((await (await post('/oauth/register', 'application/json', JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }))).json()) as { client_id: string }).client_id;
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const params = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1' });
    const location = (await fetch(`${app.base}/oauth/authorize?${params.toString()}`, { redirect: 'manual' })).headers.get('location') ?? '';
    expect(location.startsWith(`${APP_URL}/#/connect/`)).toBe(true);
    const grant = location.slice(`${APP_URL}/#/connect/`.length);
    const code = 'mcc_older_api_code';
    await held.db.execute(sql`UPDATE oauth_grants SET owner = ${OWNER}, agent = ${AGENT}, created_by = 'user_01ADMIN', code_hash = ${tokenHashOf(code)}, expires_at = ${NOW + 60_000} WHERE id = ${grant}`);
    const res = await post('/oauth/token', 'application/x-www-form-urlencoded', new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client, code_verifier: verifier }).toString());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, string>).scope).toBe('connectors');
    expect((await held.db.select({ scopes: agentTokens.scopes }).from(agentTokens).where(eq(agentTokens.agent, AGENT)))[0]?.scopes).toEqual(['connectors']);
  });
});
