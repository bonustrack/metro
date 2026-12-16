import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomInt } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import type { Session } from '@metro-labs/http/user-token';
import { agents, itemGrants } from '../src/db/schema.ts';
import { accessReader } from '../src/roles/access.ts';
import { handleRolesApiRequest } from '../src/roles/api.ts';
import { machineGate, shownMachines } from '../src/roles/machine.ts';
import { handleServersApiRequest, type ServersApiDeps } from '../src/servers.ts';
import { agentKindOf, type ServerEntry } from '../src/server-types.ts';
import { asUser, BOSS, DIRECT, expectedFor, PLAIN, SALES, seedPeople, shareFour, type People, type Shared } from './access-fixture.ts';
import { everyoneRole } from './everyone-fixture.ts';
import { testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const EVERYBODY = [BOSS, PLAIN, SALES, DIRECT];
const IDS: Shared = { open: 'mach0000001', role: 'mach0000002', own: 'mach0000003', hidden: 'mach0000004' };
const REMOTE = 'mach0000005';
const THEIRS = 'mach0000006';
const AT = 1_790_000_000_000;

let held: TestDb;
let server: Server;
let base = '';
let people: People;

const refuse = (): Promise<never> => Promise.reject(new Error('not in this test'));

const sessionOf = (user: string): Session => ({ userId: user, sessionId: 'session', organization: TEST_OWNER, role: user === BOSS ? 'admin' : 'member', expiresAt: AT });

async function listed(owner: string): Promise<ServerEntry[]> {
  const rows = await held.db.select().from(agents).where(eq(agents.owner, owner));
  return rows.map((row) => ({ id: row.id, kind: agentKindOf(row.kind), host: row.host, name: row.name, addedAt: row.addedAt, instanceId: row.instanceId, launchedAt: row.launchedAt, avatar: row.avatar, slug: row.slug, awsConnection: row.awsConnection }));
}

const call = async (method: string, path: string, user: string): Promise<{ status: number; body: Record<string, unknown> }> => {
  const res = await fetch(`${base}${path}`, { method, headers: { authorization: await asUser(user, TEST_OWNER), 'content-type': 'application/json' }, ...(method === 'PUT' ? { body: '{}' } : {}) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const servers: ServersApiDeps = { list: listed, add: refuse, addRemote: refuse, rename: refuse, remove: refuse, avatar: refuse, move: refuse, keys, access: accessReader(() => held.db) };
  server = createServer((req, res) => {
    if (handleRolesApiRequest(req, res, { keys, db: () => held.db, now: () => AT })) return;
    if (!handleServersApiRequest(req, res, servers)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => {
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  people = await seedPeople(held.db, TEST_OWNER);
  await everyoneRole(held.db, TEST_STRANGER);
  for (const id of Object.values(IDS)) await addAgent(held.db, id, TEST_OWNER);
  await addAgent(held.db, THEIRS, TEST_STRANGER);
  await held.db.execute(sql`INSERT INTO agents (id, owner, kind, name, added_at) VALUES (${REMOTE}, ${TEST_OWNER}, 'remote', 'Desk', '2026-12-16T00:00:00.000Z')`);
  await shareFour(held.db, TEST_OWNER, people, 'machine', IDS);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('machines a member is allowed', () => {
  test('the agent list marks the machines a member may open; an admin may open them all; an agent without a server has no mark', async () => {
    for (const user of EVERYBODY) {
      const { status, body } = await call('GET', '/api/servers', user);
      expect(status).toBe(200);
      const rows = body.servers as { id: string; kind: string; machine?: boolean }[];
      expect(rows.map((row) => row.id).sort()).toEqual([...Object.values(IDS), REMOTE].sort());
      expect([user, rows.filter((row) => row.machine === true).map((row) => row.id).sort()]).toEqual([user, expectedFor(user, IDS)]);
      expect(rows.find((row) => row.id === REMOTE)).not.toHaveProperty('machine');
    }
  });

  test('a reading of a machine is refused as not found without access, and the latest readings leave it out', async () => {
    const access = accessReader(() => held.db);
    const gate = machineGate(access);
    const readings = Object.fromEntries(Object.values(IDS).map((id) => [id, { cpu: 1 }]));
    for (const user of EVERYBODY) {
      const allowed = expectedFor(user, IDS);
      for (const id of Object.values(IDS)) {
        const passed = await gate(sessionOf(user), id).then(() => true, (err: unknown) => (err as { status?: number }).status);
        expect([user, id, passed]).toEqual([user, id, allowed.includes(id) ? true : 404]);
      }
      expect([user, Object.keys(await shownMachines(access, sessionOf(user), readings)).sort()]).toEqual([user, allowed]);
    }
  });

  test('only an admin sets who may open a machine; an agent without a server and another organization\'s machine are not machines here', async () => {
    const everyone = people.everyone.id;
    expect((await call('PUT', `/api/grants/machine/${IDS.hidden}/${everyone}`, PLAIN)).status).toBe(403);
    expect((await call('GET', `/api/grants/machine/${IDS.hidden}`, PLAIN)).status).toBe(403);
    const before = await call('GET', `/api/grants/machine/${IDS.hidden}`, BOSS);
    expect(before.body).toEqual({ grants: [] });
    const given = await call('PUT', `/api/grants/machine/${IDS.hidden}/${everyone}`, BOSS);
    expect(given.status).toBe(200);
    expect(given.body.grants).toEqual([{ subject: { kind: 'role', id: everyone }, policy: null, createdAt: AT }]);
    expect((await call('PUT', `/api/grants/machine/${IDS.hidden}/${everyone}`, BOSS)).body.grants).toHaveLength(1);
    const rows = ((await call('GET', '/api/servers', PLAIN)).body.servers as { id: string; machine?: boolean }[]).filter((row) => row.machine === true);
    expect(rows.map((row) => row.id).sort()).toEqual([IDS.open, IDS.hidden].sort());
    expect((await call('DELETE', `/api/grants/machine/${IDS.hidden}/${everyone}`, BOSS)).body).toEqual({ grants: [] });
    for (const id of [REMOTE, THEIRS, 'mach0000009']) {
      expect([id, (await call('GET', `/api/grants/machine/${id}`, BOSS)).status]).toEqual([id, 404]);
      expect([id, (await call('PUT', `/api/grants/machine/${id}/${everyone}`, BOSS)).status]).toEqual([id, 404]);
    }
  });

  test('an agent that leaves its organization, or is deleted, takes its machine grants with it', async () => {
    await leaveOrganization(held.db, IDS.open);
    expect(await held.db.select({ id: itemGrants.id }).from(itemGrants).where(eq(itemGrants.machine, IDS.open))).toEqual([]);
    expect(await held.db.select({ id: itemGrants.id }).from(itemGrants).where(eq(itemGrants.machine, IDS.role))).toHaveLength(1);
    await held.db.delete(agents).where(eq(agents.id, IDS.role));
    expect(await held.db.select({ id: itemGrants.id }).from(itemGrants).where(eq(itemGrants.machine, IDS.role))).toEqual([]);
  });
});
