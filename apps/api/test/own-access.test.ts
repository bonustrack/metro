import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { tokenHashOf } from '@metro-labs/connectors/db/agent-tokens';
import { approvalStore } from '@metro-labs/connectors/db/mcp-approvals';
import { MEMBER_TOKENS_MAX } from '@metro-labs/connectors/db/member-tokens';
import { GATEWAY_ONLY, openGrant, redeemGrant, type RequestedScopes } from '@metro-labs/connectors/db/oauth-grants';
import { handleAccessApiRequest } from '../src/access/api.ts';
import { handleOauthGrantsRequest } from '../src/agents/oauth-grants-api.ts';
import { connectors, mcpApprovals, memberships, memberTokens, oauthGrants, users } from '../src/db/schema.ts';
import { asUser, BOSS, DIRECT, grant, PLAIN, SALES, seedPeople, type People } from './access-fixture.ts';
import { request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const SENTENCE = 'The gateway is not shared with you. An admin can allow it.';
const CONN = 'conn0000001';

let held: TestDb;
let server: Server;
let base = '';
let people: People;
let seats: Record<string, string> = {};

async function call(user: string, path: string, method = 'GET', body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await request(`${base}${path}`, method, await asUser(user, TEST_OWNER), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const makeKey = (user: string, body: unknown) => call(user, '/api/access/keys', 'POST', body);
const keysOf = (answer: { body: Record<string, unknown> }) => answer.body.keys as { id: string; label: string; scopes: string[]; revokedAt: number | null }[];

async function ask(user: string, args: string): Promise<string> {
  const asked = await approvalStore(() => held.db).request({ owner: TEST_OWNER, user }, { connector: CONN, tool: 'update_page', digest: args, preview: `{"page":"${args}"}`, token: 'tok00000001' }, NOW);
  return asked.id;
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const deps = { keys, db: () => held.db, now: () => NOW, seal: () => randomBytes(32) };
  ({ server, base } = await serve((req, res) => handleAccessApiRequest(req, res, deps) || handleOauthGrantsRequest(req, res, deps)));
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  people = await seedPeople(held.db, TEST_OWNER);
  seats = Object.fromEntries((await held.db.select().from(memberships)).map((row) => [row.userId, row.id]));
  await held.db.update(users).set({ name: 'Sam Sales' }).where(eq(users.id, SALES));
  await held.db.update(users).set({ email: 'plain@acme.test' }).where(eq(users.id, PLAIN));
}, PGLITE_STEP_MS);

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await held.close();
});

describe('a member\'s own keys', () => {
  test('a member makes, lists and revokes their keys; the key shows once and only its hash is kept', async () => {
    expect((await call(PLAIN, '/api/access')).body).toEqual({ keys: [], gateway: false });
    const made = await makeKey(PLAIN, { label: ' Laptop ' });
    expect(made.status).toBe(201);
    const token = made.body.token as string;
    expect(token).toMatch(/^mcp_[A-Za-z0-9_-]{43}$/);
    expect(made.body.key).toMatchObject({ label: 'Laptop', scopes: ['connectors'], createdAt: NOW, lastUsedAt: null, revokedAt: null });
    const [row] = await held.db.select().from(memberTokens);
    expect(row).toMatchObject({ membership: seats[PLAIN], tokenHash: tokenHashOf(token) });
    expect(JSON.stringify(row)).not.toContain(token);
    const id = (made.body.key as { id: string }).id;
    expect(keysOf(await call(PLAIN, '/api/access')).map((key) => key.id)).toEqual([id]);
    expect((await call(SALES, `/api/access/keys/${id}`, 'DELETE')).status).toBe(404);
    expect((await call(PLAIN, `/api/access/keys/${id}`, 'DELETE')).body).toEqual({ revoked: true });
    expect(keysOf(await call(PLAIN, '/api/access'))[0]?.revokedAt).toBe(NOW);
    expect((await call(PLAIN, '/api/access/keys/nokey000001', 'DELETE')).status).toBe(404);
  });

  test('the label and the scopes are checked, and the gateway scope needs the gateway grant', async () => {
    expect((await makeKey(PLAIN, { label: '' })).status).toBe(400);
    expect((await makeKey(PLAIN, { label: 'x', scopes: [] })).status).toBe(400);
    expect((await makeKey(PLAIN, { label: 'x', scopes: ['admin'] })).status).toBe(400);
    expect(await makeKey(PLAIN, { label: 'x', scopes: ['gateway'] })).toEqual({ status: 403, body: { error: SENTENCE } });
    await grant(held.db, TEST_OWNER, { kind: 'gateway' }, people.everyone);
    expect((await call(PLAIN, '/api/access')).body.gateway).toBe(true);
    expect(((await makeKey(PLAIN, { label: 'x', scopes: ['memory', 'gateway'] })).body.key as { scopes: string[] }).scopes).toEqual(['gateway', 'memory']);
    expect((await call(BOSS, '/api/access')).body.gateway).toBe(true);
  });

  test(`a member keeps ${String(MEMBER_TOKENS_MAX)} live keys at most`, async () => {
    for (let i = 0; i < MEMBER_TOKENS_MAX; i += 1) expect((await makeKey(SALES, { label: `key ${String(i)}` })).status).toBe(201);
    const refused = await makeKey(SALES, { label: 'one more' });
    expect(refused.status).toBe(409);
    const [first] = keysOf(await call(SALES, '/api/access'));
    await call(SALES, `/api/access/keys/${first?.id ?? ''}`, 'DELETE');
    expect((await makeKey(SALES, { label: 'one more' })).status).toBe(201);
    expect((await makeKey(PLAIN, { label: 'another person' })).status).toBe(201);
  });

  test("an admin sees and revokes a member's keys from the member's row; a member cannot", async () => {
    const id = ((await makeKey(PLAIN, { label: 'Laptop' })).body.key as { id: string }).id;
    const path = `/api/organization/members/${seats[PLAIN] ?? ''}/keys`;
    expect(keysOf(await call(BOSS, path)).map((key) => key.id)).toEqual([id]);
    expect((await call(SALES, path)).status).toBe(403);
    expect((await call(SALES, `${path}/${id}`, 'DELETE')).status).toBe(403);
    expect((await call(BOSS, '/api/organization/members/om_01NOBODY0000000000000000000/keys')).status).toBe(404);
    expect((await call(BOSS, `${path}/${id}`, 'DELETE')).body).toEqual({ revoked: true });
    expect(keysOf(await call(PLAIN, '/api/access'))[0]?.revokedAt).toBe(NOW);
  });
});

describe("a member's own approvals", () => {
  beforeEach(async () => {
    await held.db.insert(connectors).values({ id: CONN, owner: TEST_OWNER, name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'none', createdBy: BOSS, createdAt: 'now', updatedAt: 'now' });
  });

  test('each member sees their own; an admin sees every member\'s with who asked, and never an agent\'s', async () => {
    await addRemoteAgent(held.db, 'remote00001', TEST_OWNER, 'Laptop');
    await approvalStore(() => held.db).request({ owner: TEST_OWNER, agent: 'remote00001' }, { connector: CONN, tool: 'search', digest: 'd0', preview: '{}' }, NOW);
    const sam = await ask(SALES, 'd1');
    const plain = await ask(PLAIN, 'd2');
    const own = (await call(SALES, '/api/access/approvals')).body.approvals as Record<string, unknown>[];
    expect(own).toEqual([{ id: sam, connector: CONN, connectorKey: 'notion', connectorName: 'Notion', connectorUrl: 'https://mcp.notion.com/mcp', tool: 'update_page', preview: '{"page":"d1"}', requestedAt: NOW, requestedBy: 'Sam Sales' }]);
    const all = (await call(BOSS, '/api/access/approvals')).body.approvals as { id: string; requestedBy: string }[];
    expect(all.map((row) => [row.id, row.requestedBy]).sort()).toEqual([[sam, 'Sam Sales'], [plain, 'plain@acme.test']].sort());
    expect(((await call(DIRECT, '/api/access/approvals')).body.approvals as unknown[]).length).toBe(0);
  });

  test('the asker or an admin answers; anyone else gets 404, and an answered one is gone', async () => {
    const sam = await ask(SALES, 'd1');
    const plain = await ask(PLAIN, 'd2');
    expect((await call(PLAIN, `/api/access/approvals/${sam}`, 'POST', { decision: 'allow' })).status).toBe(404);
    expect((await call(SALES, `/api/access/approvals/${sam}`, 'POST', { decision: 'maybe' })).status).toBe(400);
    expect((await call(SALES, `/api/access/approvals/${sam}`, 'POST', { decision: 'allow' })).body).toEqual({ answered: true });
    expect((await call(SALES, `/api/access/approvals/${sam}`, 'POST', { decision: 'allow' })).status).toBe(404);
    expect((await call(BOSS, `/api/access/approvals/${plain}`, 'POST', { decision: 'deny' })).body).toEqual({ answered: true });
    const states = await held.db.select({ id: mcpApprovals.id, state: mcpApprovals.state }).from(mcpApprovals);
    expect(Object.fromEntries(states.map((row) => [row.id, row.state]))).toEqual({ [sam]: 'allow', [plain]: 'deny' });
  });
});

describe('sign in with Metro as yourself', () => {
  const open = (requested: RequestedScopes | null = null): Promise<string> => openGrant(held.db, { clientId: 'mc1.test.sig', clientName: 'Claude', redirectUri: 'https://claude.ai/api/mcp/auth_callback', codeChallenge: 'c'.repeat(43), state: 'st-1', requested }, NOW);

  test('the grant tells the page whether the caller is an admin', async () => {
    const id = await open();
    expect((await call(PLAIN, `/api/oauth/grants/${id}`)).body.admin).toBe(false);
    expect((await call(BOSS, `/api/oauth/grants/${id}`)).body.admin).toBe(true);
  });

  test('any member allows it for themselves, with the scopes they chose, and the code makes a key of that member', async () => {
    const id = await open();
    expect((await call(PLAIN, `/api/oauth/grants/${id}`, 'POST', { decision: 'allow', agent: 'remote00001' })).status).toBe(403);
    expect((await call(PLAIN, `/api/oauth/grants/${id}`, 'POST', { decision: 'allow', self: true, scopes: ['gateway'] })).status).toBe(400);
    const answer = await call(PLAIN, `/api/oauth/grants/${id}`, 'POST', { decision: 'allow', self: true, scopes: ['connectors', 'memory'] });
    expect(answer.status).toBe(200);
    const [row] = await held.db.select().from(oauthGrants);
    expect(row).toMatchObject({ owner: TEST_OWNER, agent: null, membership: seats[PLAIN], createdBy: PLAIN, scopes: ['connectors', 'memory'] });
    const code = new URL(answer.body.redirect as string).searchParams.get('code') ?? '';
    expect(await redeemGrant(held.db, code, NOW)).toMatchObject({ owner: TEST_OWNER, membership: seats[PLAIN], scopes: ['connectors', 'memory'] });
  });

  test(`a member with ${String(MEMBER_TOKENS_MAX)} live keys cannot allow another app`, async () => {
    for (let i = 0; i < MEMBER_TOKENS_MAX; i += 1) await makeKey(PLAIN, { label: `key ${String(i)}` });
    const id = await open();
    expect((await call(PLAIN, `/api/oauth/grants/${id}`, 'POST', { decision: 'allow', self: true })).status).toBe(409);
  });

  test('an app that asked for AI models needs the gateway shared with the person, and gets nothing else', async () => {
    const answer = (user: string, id: string, scopes: string[]) => call(user, `/api/oauth/grants/${id}`, 'POST', { decision: 'allow', self: true, scopes });
    const id = await open(GATEWAY_ONLY);
    expect(await answer(PLAIN, id, ['gateway'])).toEqual({ status: 403, body: { error: SENTENCE } });
    await grant(held.db, TEST_OWNER, { kind: 'gateway' }, people.everyone);
    expect((await answer(PLAIN, id, ['connectors'])).status).toBe(400);
    const allowed = await answer(PLAIN, id, ['gateway']);
    expect(allowed.status).toBe(200);
    const code = new URL(allowed.body.redirect as string).searchParams.get('code') ?? '';
    expect(await redeemGrant(held.db, code, NOW)).toMatchObject({ membership: seats[PLAIN], scopes: ['gateway'] });
  });

  test('an admin always has the gateway, and a decline says when it is not shared with the person', async () => {
    const decline = async (user: string, requested: RequestedScopes | null): Promise<string | null> => {
      const answer = await call(user, `/api/oauth/grants/${await open(requested)}`, 'POST', { decision: 'deny' });
      const back = new URL(answer.body.redirect as string).searchParams;
      expect(back.get('error')).toBe('access_denied');
      return back.get('error_description');
    };
    expect((await call(BOSS, `/api/oauth/grants/${await open(GATEWAY_ONLY)}`, 'POST', { decision: 'allow', self: true, scopes: ['gateway'] })).status).toBe(200);
    expect(await decline(PLAIN, GATEWAY_ONLY)).toBe(SENTENCE);
    expect(await decline(BOSS, GATEWAY_ONLY)).toBe('The person declined in Metro.');
    expect(await decline(PLAIN, null)).toBe('The person declined in Metro.');
  });
});
