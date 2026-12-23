import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { agentConnection } from '@metro-labs/connectors/model-agent';
import { modelDetailOf, openModelSecret } from '@metro-labs/connectors/model-secret';
import { modelConnections } from '../src/db/schema.ts';
import { auth, bearer, TEST_OWNER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { json, provider, startApi, type Api, type Provider, type SentRequest } from './org-models-fixture.ts';

const TOKEN = 'POST https://oauth2.googleapis.com/token';
const USERINFO = 'GET https://www.googleapis.com/oauth2/v2/userinfo';
const LOAD = 'POST https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist';
const ONBOARD = 'POST https://daily-cloudcode-pa.googleapis.com/v1internal:onboardUser';
const MODELS = 'POST https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels';
const REDIRECT = 'http://localhost:51121/oauth-callback';

let held: TestDb;
let api: Api;
let google: Provider;
let now = Date.parse('2026-12-02T08:00:00.000Z');

interface View {
  id: string;
  provider: string;
  signedOut: boolean;
  account: { email: string | null; plan: string | null };
}

const call = async (method: string, path: string, body?: unknown, authorization?: string): Promise<Response> => {
  now += 1;
  return fetch(`${api.base}${path}`, {
    method,
    redirect: 'manual',
    headers: { authorization: authorization ?? (await auth(TEST_OWNER)), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};

const data = async <T>(res: Response): Promise<T> => (await res.json()) as T;

const formOf = (sent: SentRequest | undefined): Record<string, string> => Object.fromEntries(new URLSearchParams(sent?.body ?? ''));

const sentTo = (path: string): SentRequest[] => google.sent.filter((sent) => sent.url.endsWith(path));

async function begin(body: Record<string, unknown> = {}): Promise<URL> {
  const res = await call('POST', '/api/models/gemini/login', body);
  expect(res.status).toBe(200);
  return new URL((await data<{ authorizeUrl: string }>(res)).authorizeUrl);
}

const landed = (url: URL): string => `${REDIRECT}?state=${url.searchParams.get('state') ?? ''}&code=CODE_1&scope=email`;

function account(email: string, load: Record<string, unknown>): void {
  google.replies.set(TOKEN, () => json({ access_token: 'ya29.ACCESS_1', refresh_token: '1//REFRESH_1', expires_in: 3600 }));
  google.replies.set(USERINFO, () => json({ email }));
  google.replies.set(LOAD, () => json(load));
}

const paid = { currentTier: { id: 'standard-tier' }, paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' }, cloudaicompanionProject: 'assigned-project-1' };

async function signIn(email = 'less@example.com'): Promise<View> {
  const url = await begin();
  account(email, paid);
  const res = await call('POST', '/api/models/gemini/callback', { url: landed(url) });
  expect(res.status).toBe(200);
  return (await data<{ connection: View }>(res)).connection;
}

async function stored(id: string): Promise<{ secret: ReturnType<typeof openModelSecret>; detail: ReturnType<typeof modelDetailOf>; revision: number }> {
  const row = (await held.db.select().from(modelConnections).where(eq(modelConnections.id, id)))[0];
  const key = api.models.key();
  if (row === undefined || key === null) throw new Error('not stored');
  return { secret: openModelSecret(key, row), detail: modelDetailOf(row.detail), revision: row.revision };
}

beforeAll(async () => {
  held = await testDb();
  google = provider();
  api = await startApi(() => held.db, () => now, google.fetch);
}, PGLITE_START_MS);

beforeEach(async () => {
  now += 60_000;
  google.sent.length = 0;
  google.replies.clear();
  await held.reset();
}, PGLITE_STEP_MS);

afterAll(async () => {
  await api.close();
  await held.close();
});

describe('Sign in with Google', () => {
  test('the pasted address is exchanged with PKCE, the account is read from Code Assist, and the tokens are sealed', async () => {
    const url = await begin();
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ redirect_uri: REDIRECT, response_type: 'code', access_type: 'offline', prompt: 'consent', code_challenge_method: 'S256' });
    expect(url.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/cloud-platform');
    expect(url.searchParams.has('login_hint')).toBe(false);
    account('less@example.com', paid);
    const res = await call('POST', '/api/models/gemini/callback', { url: landed(url) });
    expect(res.status).toBe(200);
    const { connection } = await data<{ connection: View }>(res);
    expect(connection).toMatchObject({ provider: 'gemini', signedOut: false, account: { email: 'less@example.com', plan: 'Google AI Pro' } });
    const form = formOf(sentTo('/token')[0]);
    expect(form).toMatchObject({ grant_type: 'authorization_code', code: 'CODE_1', redirect_uri: REDIRECT });
    expect(createHash('sha256').update(form.code_verifier ?? '').digest('base64url')).toBe(url.searchParams.get('code_challenge') ?? '');
    const load = sentTo(':loadCodeAssist')[0];
    expect(load?.headers.get('authorization')).toBe('Bearer ya29.ACCESS_1');
    expect(load?.headers.get('user-agent')).toStartWith('antigravity/cli/');
    expect(load?.headers.get('x-client-name')).toBeNull();
    expect(JSON.parse(load?.body ?? '{}')).toMatchObject({ mode: 1, metadata: { ideType: 9, pluginType: 2 } });
    expect((await stored(connection.id)).secret).toEqual({ kind: 'gemini', accessToken: 'ya29.ACCESS_1', refreshToken: '1//REFRESH_1', expiresAt: expect.any(Number), project: 'assigned-project-1' });
    expect((await call('POST', '/api/models/gemini/callback', { url: landed(url) })).status).toBe(400);
  });

  test('a new account is onboarded on its default tier and keeps the project Google assigns', async () => {
    const url = await begin();
    account('new@example.com', { allowedTiers: [{ id: 'free-tier' }, { id: 'g1-pro-tier', name: 'Google AI Pro', isDefault: true }] });
    google.replies.set(ONBOARD, () => json({ done: true, response: { cloudaicompanionProject: { id: 'fresh-project-9' } } }));
    const { connection } = await data<{ connection: View }>(await call('POST', '/api/models/gemini/callback', { url: landed(url) }));
    expect(connection.account).toMatchObject({ email: 'new@example.com', plan: 'Google AI Pro' });
    expect(JSON.parse(sentTo(':onboardUser')[0]?.body ?? '{}')).toEqual({ tierId: 'g1-pro-tier', metadata: { ideType: 9, platform: expect.any(Number), pluginType: 2 } });
    expect((await stored(connection.id)).secret).toMatchObject({ project: 'fresh-project-9' });
  });

  test('a typed project goes to Code Assist for a licensed account, and a bad one is refused before the sign-in', async () => {
    expect((await call('POST', '/api/models/gemini/login', { project: 'Not A Project' })).status).toBe(400);
    const url = await begin({ project: 'licensed-project-7' });
    account('work@example.com', { currentTier: { id: 'standard-tier', name: 'Code Assist' } });
    const { connection } = await data<{ connection: View }>(await call('POST', '/api/models/gemini/callback', { url: landed(url) }));
    expect(JSON.parse(sentTo(':loadCodeAssist')[0]?.body ?? '{}')).toMatchObject({ cloudaicompanionProject: 'licensed-project-7', metadata: { duetProject: 'licensed-project-7' } });
    expect((await stored(connection.id)).secret).toMatchObject({ project: 'licensed-project-7' });
  });

  test('an account Google refuses, a denied consent, an account with no project and someone else finishing save nothing', async () => {
    const refusedUrl = await begin();
    account('team@example.com', { ineligibleTiers: [{ tierId: 'free-tier', reasonCode: 'DASHER_USER', reasonMessage: 'Not eligible' }] });
    const refusedRes = await call('POST', '/api/models/gemini/callback', { url: landed(refusedUrl) });
    expect(refusedRes.status).toBe(400);
    expect((await data<{ error: string }>(refusedRes)).error).toContain('Google Workspace account');
    const bare = await begin();
    account('bare@example.com', { currentTier: { id: 'standard-tier' } });
    expect((await call('POST', '/api/models/gemini/callback', { url: landed(bare) })).status).toBe(400);
    expect((await call('POST', '/api/models/gemini/callback', { url: `${REDIRECT}?error=access_denied` })).status).toBe(400);
    const mine = await begin();
    account('less@example.com', paid);
    const other = await bearer({ org_id: TEST_OWNER, role: 'admin', sub: 'user_02OTHER' });
    expect((await call('POST', '/api/models/gemini/callback', { url: landed(mine) }, other)).status).toBe(403);
    const member = await bearer({ org_id: TEST_OWNER, role: 'member', sub: 'user_03MEMBER' });
    expect((await call('POST', '/api/models/gemini/login', {}, member)).status).toBe(403);
    expect(await held.db.$count(modelConnections)).toBe(0);
  });

  test('signing in again keeps the connection for the same account and refuses another one', async () => {
    const connection = await signIn();
    const again = await begin({ connection: connection.id });
    expect(again.searchParams.get('login_hint')).toBe('less@example.com');
    account('Less@Example.com', { ...paid, cloudaicompanionProject: 'assigned-project-2' });
    const res = await call('POST', '/api/models/gemini/callback', { url: landed(again) });
    expect(res.status).toBe(200);
    expect((await data<{ connection: View }>(res)).connection.id).toBe(connection.id);
    expect(await stored(connection.id)).toMatchObject({ secret: { project: 'assigned-project-2' }, revision: 2 });
    const other = await begin({ connection: connection.id });
    account('someone@example.com', paid);
    expect((await call('POST', '/api/models/gemini/callback', { url: landed(other) })).status).toBe(409);
    expect(await held.db.$count(modelConnections)).toBe(1);
  });
});

describe('a Gemini connection', () => {
  test('takes no API key, and its credential reaches only the gateway', async () => {
    expect((await call('POST', '/api/models', { provider: 'gemini', apiKey: 'AIza-key' })).status).toBe(400);
    const connection = await signIn();
    expect((await call('PATCH', `/api/models/${connection.id}`, { apiKey: 'AIza-key' })).status).toBe(400);
    const row = (await held.db.select().from(modelConnections).where(eq(modelConnections.id, connection.id)))[0];
    const key = api.models.key();
    if (row === undefined || key === null) throw new Error('not stored');
    expect(agentConnection(key, row)).toMatchObject({ provider: 'gemini', auth: 'gemini', signedOut: false, credential: { accessToken: 'ya29.ACCESS_1', project: 'assigned-project-1' } });
    const listed = await data<{ connections: Record<string, unknown>[] }>(await call('GET', '/api/models'));
    expect(JSON.stringify(listed)).not.toContain('ACCESS_1');
    expect(JSON.stringify(listed)).not.toContain('REFRESH_1');
  });

  test('lists the Gemini text models of the account, renewing a token near its end first', async () => {
    const connection = await signIn();
    google.replies.set(MODELS, () => json({ models: { 'gemini-3-pro': { displayName: 'Gemini 3 Pro' }, 'gemini-3-flash': {}, 'gemini-3-pro-image': {}, 'gemini-nano-banana-3': {}, 'gemini-3.1-flash-preview': { displayName: 'Nano Banana 2' }, 'gemini-omni-1.2-flash': {}, 'claude-sonnet-5': { displayName: 'Claude' } } }));
    const first = await data<{ models: { id: string; name: string }[] }>(await call('GET', `/api/models/${connection.id}/models`));
    expect(first.models).toEqual([{ id: 'gemini-3-pro', name: 'Gemini 3 Pro' }, { id: 'gemini-3-flash', name: 'gemini-3-flash' }]);
    expect(JSON.parse(sentTo(':fetchAvailableModels')[0]?.body ?? '{}')).toEqual({ project: 'assigned-project-1' });
    expect(sentTo('/token')).toHaveLength(1);
    now += 2 * 60 * 60_000;
    google.replies.set(TOKEN, () => json({ access_token: 'ya29.ACCESS_2', expires_in: 3600 }));
    google.replies.set(MODELS, (sent) => (sent.headers.get('authorization') === 'Bearer ya29.ACCESS_2' ? json({ models: { 'gemini-4-pro': {} } }) : json({ error: { message: 'expired' } }, 401)));
    const later = await data<{ models: { id: string }[] }>(await call('GET', `/api/models/${connection.id}/models`));
    expect(later.models.map((model) => model.id)).toEqual(['gemini-4-pro']);
    expect(formOf(sentTo('/token').at(-1))).toMatchObject({ grant_type: 'refresh_token', refresh_token: '1//REFRESH_1' });
    expect(await stored(connection.id)).toMatchObject({ secret: { accessToken: 'ya29.ACCESS_2', refreshToken: '1//REFRESH_1', project: 'assigned-project-1' }, revision: 2 });
  });

  test('a refresh token Google no longer takes signs the connection out', async () => {
    const connection = await signIn();
    now += 2 * 60 * 60_000;
    google.replies.set(TOKEN, () => json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400));
    expect((await call('GET', `/api/models/${connection.id}/models`)).status).toBe(400);
    expect((await stored(connection.id)).detail.signedOut).toBe(true);
    const listed = await data<{ connections: View[] }>(await call('GET', '/api/models'));
    expect(listed.connections[0]).toMatchObject({ id: connection.id, signedOut: true });
  });
});
