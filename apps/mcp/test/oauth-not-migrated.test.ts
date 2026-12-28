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
  await held.client.exec('ALTER TABLE "oauth_grants" DROP CONSTRAINT "oauth_grants_scopes_check", DROP CONSTRAINT "oauth_grants_requested_check", DROP COLUMN "requested"');
  await held.db.insert(agents).values({ id: AGENT, owner: OWNER, kind: 'remote', host: null, name: 'Laptop', addedAt: '2026-12-06T00:00:00.000Z', slug: AGENT });
  app = await startApp(held.db, fetch, { now: () => NOW });
}, PGLITE_START_MS);

afterAll(async () => {
  await app.close();
  await held.close();
});

const post = (path: string, type: string, body: string): Promise<Response> => fetch(`${app.base}${path}`, { method: 'POST', headers: { 'content-type': type }, body });

interface Asked {
  client: string;
  verifier: string;
  answer: Response;
}

async function ask(extra: Record<string, string> = {}): Promise<Asked> {
  const client = ((await (await post('/oauth/register', 'application/json', JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }))).json()) as { client_id: string }).client_id;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const params = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', ...extra });
  return { client, verifier, answer: await fetch(`${app.base}/oauth/authorize?${params.toString()}`, { redirect: 'manual' }) };
}

const grantOf = (answer: Response): string => {
  const location = answer.headers.get('location') ?? '';
  expect(location.startsWith(`${APP_URL}/#/connect/`)).toBe(true);
  return location.slice(`${APP_URL}/#/connect/`.length);
};

const exchange = (asked: Asked, code: string): Promise<Response> =>
  post('/oauth/token', 'application/x-www-form-urlencoded', new URLSearchParams({ grant_type: 'authorization_code', code, client_id: asked.client, code_verifier: asked.verifier }).toString());

describe('mcp.metro.box started before api.metro.box kept what an app asks for', () => {
  test('a sign-in without gateway opens and keeps the scopes that were approved', async () => {
    const asked = await ask({ scope: 'connectors memory' });
    const code = 'mcc_older_api_scopes';
    await held.db.execute(sql`UPDATE oauth_grants SET owner = ${OWNER}, agent = ${AGENT}, created_by = 'user_01ADMIN', code_hash = ${tokenHashOf(code)}, scopes = '{connectors,memory}', expires_at = ${NOW + 60_000} WHERE id = ${grantOf(asked.answer)}`);
    const res = await exchange(asked, code);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, string>).scope).toBe('connectors memory');
  });

  test('a sign-in for the gateway waits for the migration instead of becoming one for connectors', async () => {
    const { answer } = await ask({ scope: 'gateway' });
    expect(answer.status).toBe(503);
    expect(((await answer.json()) as Record<string, string>).error_description).toBe('Metro cannot connect apps to AI models yet. Try again in a few minutes.');
    expect(await held.db.execute(sql`SELECT count(*)::int AS open FROM oauth_grants WHERE code_hash IS NULL`)).toMatchObject({ rows: [{ open: 0 }] });
  });
});

describe('mcp.metro.box started before api.metro.box added the grant scopes', () => {
  beforeAll(async () => {
    await held.client.exec('ALTER TABLE "oauth_grants" DROP COLUMN "scopes"');
    await held.db.delete(agentTokens);
  });

  test('still opens a sign-in and turns its code into a key for connectors', async () => {
    const asked = await ask();
    const code = 'mcc_older_api_code';
    await held.db.execute(sql`UPDATE oauth_grants SET owner = ${OWNER}, agent = ${AGENT}, created_by = 'user_01ADMIN', code_hash = ${tokenHashOf(code)}, expires_at = ${NOW + 60_000} WHERE id = ${grantOf(asked.answer)}`);
    const res = await exchange(asked, code);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, string>).scope).toBe('connectors');
    expect((await held.db.select({ scopes: agentTokens.scopes }).from(agentTokens).where(eq(agentTokens.agent, AGENT)))[0]?.scopes).toEqual(['connectors']);
  });
});
