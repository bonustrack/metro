import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomInt } from 'node:crypto';
import { handleRolesApiRequest, type RolesApiDeps } from '../src/roles/api.ts';
import { sql } from 'drizzle-orm';
import { connectors, memberships, memoryStores, skills, users } from '../src/db/schema.ts';
import { bearer, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ADMIN = 'user_01ROLEADMIN';
const MEMBER = 'user_01ROLEMEMBER';
const STRANGER = 'user_01ROLESTRANGER';
const ADMIN_SEAT = 'om_00000000000000000000000001';
const MEMBER_SEAT = 'om_00000000000000000000000002';
const STRANGER_SEAT = 'om_00000000000000000000000003';
const CONNECTOR = 'conn0000001';
const THEIR_CONNECTOR = 'conn0000002';
const SKILL = 'skill000001';
const STORE = 'store000001';
const AT = 1_790_000_000_000;
const ROLE_RE = /^role_[0-9A-HJKMNP-TV-Z]{26}$/;

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

interface RoleView {
  id: string;
  name: string;
  builtin: string | null;
  members: string[];
}

interface GrantView {
  subject: { kind: string; id: string };
  policy: Record<string, unknown> | null;
}

let held: TestDb;
let server: Server;
let host = '';

beforeAll(async () => {
  held = await testDb();
  const deps: RolesApiDeps = { keys: await testKeys(), db: () => held.db, now: () => AT };
  server = createServer((req, res) => {
    if (!handleRolesApiRequest(req, res, deps)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => {
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}, PGLITE_START_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

beforeEach(async () => {
  await held.reset();
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
  await held.db.insert(users).values([ADMIN, MEMBER, STRANGER].map((id) => ({ id, updatedAt: AT })));
  await held.db.insert(memberships).values([
    { id: ADMIN_SEAT, organization: TEST_OWNER, userId: ADMIN, role: 'admin', createdAt: AT, updatedAt: AT },
    { id: MEMBER_SEAT, organization: TEST_OWNER, userId: MEMBER, role: 'member', createdAt: AT, updatedAt: AT },
    { id: STRANGER_SEAT, organization: TEST_STRANGER, userId: STRANGER, role: 'admin', createdAt: AT, updatedAt: AT },
  ]);
  await held.db.insert(connectors).values([
    { id: CONNECTOR, owner: TEST_OWNER, name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'header', createdBy: ADMIN, createdAt: AT, updatedAt: AT },
    { id: THEIR_CONNECTOR, owner: TEST_STRANGER, name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'header', createdBy: STRANGER, createdAt: AT, updatedAt: AT },
  ]);
  await held.db.insert(skills).values({ id: SKILL, owner: TEST_OWNER, name: 'report', description: 'Weekly report', origin: 'page', revision: 1, createdBy: ADMIN, createdAt: AT, updatedAt: AT });
  await held.db.insert(memoryStores).values({ id: STORE, owner: TEST_OWNER, name: 'Handbook', slug: 'handbook', createdAt: AT, createdBy: ADMIN });
}, PGLITE_STEP_MS);

async function call(method: string, path: string, body?: unknown, who = ADMIN): Promise<Answer> {
  const org = who === STRANGER ? TEST_STRANGER : TEST_OWNER;
  const headers: Record<string, string> = { authorization: await bearer({ sub: who, org_id: org, role: who === MEMBER ? 'member' : 'admin' }) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`http://${host}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>) };
}

const rolesOf = async (who = ADMIN): Promise<RoleView[]> => (await call('GET', '/api/roles', undefined, who)).body.roles as RoleView[];

const everyone = async (): Promise<string> => (await rolesOf()).find((role) => role.builtin === 'everyone')?.id ?? '';

const grantsOf = (answer: Answer): GrantView[] => answer.body.grants as GrantView[];

describe('roles', () => {
  test('every member reads the roles with Everyone first; only admins create, rename, fill and delete them', async () => {
    const [first] = await rolesOf(MEMBER);
    expect(first).toMatchObject({ name: 'Everyone', builtin: 'everyone', members: [] });
    expect(first?.id).toMatch(ROLE_RE);
    expect((await call('POST', '/api/roles', { name: 'Sales' }, MEMBER)).status).toBe(403);
    const made = await call('POST', '/api/roles', { name: '  Sales\n' });
    expect(made.status).toBe(200);
    const sales = made.body.role as RoleView;
    expect(sales).toMatchObject({ name: 'Sales', builtin: null, members: [] });
    expect((await call('POST', '/api/roles', { name: 'sales' })).status).toBe(409);
    expect((await call('POST', '/api/roles', { name: 'everyone' })).status).toBe(409);
    expect((await call('POST', '/api/roles', { name: ' ' })).status).toBe(400);
    expect((await call('POST', '/api/roles', { name: 'x'.repeat(65) })).status).toBe(400);
    expect((await call('PATCH', `/api/roles/${sales.id}`, { name: 'Support' })).body.role).toMatchObject({ name: 'Support' });
    expect((await call('PATCH', `/api/roles/${first?.id ?? ''}`, { name: 'All' })).status).toBe(400);
    expect((await call('PUT', `/api/roles/${sales.id}/members/${MEMBER_SEAT}`, undefined, MEMBER)).status).toBe(403);
    expect((await call('PUT', `/api/roles/${sales.id}/members/${MEMBER_SEAT}`)).body.role).toMatchObject({ members: [MEMBER_SEAT] });
    expect((await call('PUT', `/api/roles/${sales.id}/members/${STRANGER_SEAT}`)).status).toBe(404);
    expect((await call('PUT', `/api/roles/${first?.id ?? ''}/members/${MEMBER_SEAT}`)).status).toBe(400);
    expect((await rolesOf(MEMBER)).map((role) => [role.name, role.members])).toEqual([['Everyone', []], ['Support', [MEMBER_SEAT]]]);
    expect((await call('PATCH', `/api/roles/${sales.id}`, { name: 'Other' }, STRANGER)).status).toBe(404);
    expect((await call('DELETE', `/api/roles/${sales.id}/members/${MEMBER_SEAT}`)).body.role).toMatchObject({ members: [] });
    expect((await call('DELETE', `/api/roles/${first?.id ?? ''}`)).status).toBe(400);
    expect((await call('DELETE', `/api/roles/${sales.id}`)).body).toEqual({ deleted: true });
    expect((await rolesOf()).map((role) => role.name)).toEqual(['Everyone']);
  });

  test('a member removed from the organization leaves its roles', async () => {
    const made = (await call('POST', '/api/roles', { name: 'Sales' })).body.role as RoleView;
    await call('PUT', `/api/roles/${made.id}/members/${MEMBER_SEAT}`);
    await held.client.query('DELETE FROM memberships WHERE id = $1', [MEMBER_SEAT]);
    expect((await rolesOf()).find((role) => role.id === made.id)?.members).toEqual([]);
  });
});

describe('grants', () => {
  test('admins allow a connector, a skill, a collection and the gateway for a role or a member, and members cannot see it', async () => {
    const all = await everyone();
    const path = `/api/grants/connector/${CONNECTOR}`;
    expect((await call('GET', path, undefined, MEMBER)).status).toBe(403);
    expect(grantsOf(await call('GET', path))).toEqual([]);
    expect(grantsOf(await call('PUT', `${path}/${all}`, { policy: { write: 'ask' } }))).toMatchObject([{ subject: { kind: 'role', id: all }, policy: { write: 'ask' } }]);
    expect(grantsOf(await call('PUT', `${path}/${all}`, { policy: {} }))).toMatchObject([{ subject: { kind: 'role', id: all }, policy: {} }]);
    expect(grantsOf(await call('PUT', `${path}/${MEMBER_SEAT}`))).toMatchObject([{ subject: { id: all } }, { subject: { kind: 'member', id: MEMBER_SEAT }, policy: {} }]);
    expect((await call('PUT', `${path}/${MEMBER_SEAT}`, { policy: { write: 'maybe' } })).status).toBe(400);
    expect(grantsOf(await call('PUT', `/api/grants/skill/${SKILL}/${MEMBER_SEAT}`, { policy: { write: 'deny' } }))).toMatchObject([{ subject: { kind: 'member' }, policy: null }]);
    expect(grantsOf(await call('PUT', `/api/grants/memory/${STORE}/${all}`))).toMatchObject([{ policy: {} }]);
    expect(grantsOf(await call('PUT', `/api/grants/gateway/${all}`))).toMatchObject([{ subject: { kind: 'role', id: all }, policy: null }]);
    expect(grantsOf(await call('GET', '/api/grants/gateway'))).toHaveLength(1);
    expect(grantsOf(await call('DELETE', `${path}/${MEMBER_SEAT}`))).toMatchObject([{ subject: { id: all } }]);
  });

  test('an item, a role or a member of another organization, or none, is a 404', async () => {
    const all = await everyone();
    expect((await call('GET', `/api/grants/connector/${THEIR_CONNECTOR}`)).status).toBe(404);
    expect((await call('GET', '/api/grants/skill/skill000009')).status).toBe(404);
    expect((await call('PUT', `/api/grants/connector/${CONNECTOR}/${STRANGER_SEAT}`)).status).toBe(404);
    expect((await call('PUT', `/api/grants/connector/${CONNECTOR}/role_00000000000000000000000000`)).status).toBe(404);
    expect((await call('PUT', `/api/grants/connector/${CONNECTOR}/${all}`, undefined, STRANGER)).status).toBe(404);
    expect((await call('PUT', '/api/grants/agent/agent000001/x')).status).toBe(404);
  });

  test('a grant goes with its role, its member and its item', async () => {
    const role = (await call('POST', '/api/roles', { name: 'Sales' })).body.role as RoleView;
    const path = `/api/grants/connector/${CONNECTOR}`;
    await call('PUT', `${path}/${role.id}`);
    await call('PUT', `${path}/${MEMBER_SEAT}`);
    await call('PUT', `/api/grants/skill/${SKILL}/${MEMBER_SEAT}`);
    await call('DELETE', `/api/roles/${role.id}`);
    expect(grantsOf(await call('GET', path)).map((grant) => grant.subject.id)).toEqual([MEMBER_SEAT]);
    await held.client.query('DELETE FROM memberships WHERE id = $1', [MEMBER_SEAT]);
    expect(grantsOf(await call('GET', path))).toEqual([]);
    await call('PUT', `${path}/${await everyone()}`);
    await held.client.query('DELETE FROM connectors WHERE id = $1', [CONNECTOR]);
    expect((await held.client.query('SELECT 1 FROM item_grants WHERE connector = $1', [CONNECTOR])).rows).toEqual([]);
  });
});
