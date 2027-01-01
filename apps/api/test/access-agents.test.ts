import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { agentsReached, usersReachingAgents } from '@metro-labs/connectors/db/agent-access';
import { leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import type { Session } from '@metro-labs/http/user-token';
import { handleRemoteAgentsRequest } from '../src/agents/remote-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { routinesOf } from '../src/db/routines.ts';
import { agents, itemGrants } from '../src/db/schema.ts';
import { accessOf, accessReader, mayMachine, mayStore } from '../src/roles/access.ts';
import { handleRolesApiRequest } from '../src/roles/api.ts';
import { handleRoutinesRequest } from '../src/routines/api.ts';
import { runDue, type RoutinesDeps } from '../src/routines/runs.ts';
import { handleServersApiRequest, type ServersApiDeps } from '../src/servers.ts';
import { agentKindOf, type ServerEntry } from '../src/server-types.ts';
import { asUser, BOSS, DIRECT, expectedFor, grant, PLAIN, SALES, seedPeople, shareFour, type People, type Shared } from './access-fixture.ts';
import { everyoneRole, ownCollections } from './everyone-fixture.ts';
import { serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addAgent, addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const EVERYBODY = [BOSS, PLAIN, SALES, DIRECT];
const IDS: Shared = { open: 'agent000001', role: 'agent000002', own: 'agent000003', hidden: 'agent000004' };
const REMOTE = 'remote00001';
const THEIRS = 'agent000009';
const START = Date.parse('2026-12-17T07:00:00.000Z');
const DAILY = { every: 'day', hour: 9, minute: 30, zone: 'Europe/Zurich' };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

let held: TestDb;
let server: Server;
let base = '';
let people: People;
let now = START;
let routines: RoutinesDeps;
let started = 0;
const seal = randomBytes(32);
const signer = { kid: 'chat-key', privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey };

const refuse = (): Promise<never> => Promise.reject(new Error('reached'));

const sessionOf = (user: string): Session => ({ userId: user, sessionId: 'session', organization: TEST_OWNER, role: user === BOSS ? 'admin' : 'member', expiresAt: START });

async function listed(owner: string): Promise<ServerEntry[]> {
  const rows = await held.db.select().from(agents).where(eq(agents.owner, owner));
  return rows.map((row) => ({ id: row.id, kind: agentKindOf(row.kind), host: row.host, name: row.name, addedAt: row.addedAt, avatar: row.avatar, slug: row.slug }));
}

async function call(method: string, path: string, user: string, body?: unknown): Promise<Answer> {
  const res = await fetch(`${base}${path}`, { method, headers: { authorization: await asUser(user, TEST_OWNER), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const ids = (answer: Answer, key: string): string[] => (answer.body[key] as { id: string }[]).map((row) => row.id).sort();

const share = (id: string, user: string): Promise<Answer> => call('PUT', `/api/grants/agent/${id}/${people.direct.id}`, user, {});

const unshare = (id: string): Promise<Answer> => call('DELETE', `/api/grants/agent/${id}/${people.direct.id}`, BOSS);

async function made(path: string, key: string, user: string, body: unknown): Promise<string> {
  const res = await call('POST', path, user, body);
  expect(res.status).toBe(200);
  return (res.body[key] as { id: string }).id;
}

const startChat = (user: string, agent: string, extra: Record<string, unknown> = {}): Promise<string> => made('/api/chats', 'chat', user, { agent, text: 'Hello', ...extra });

const addRoutine = (user: string, agent: string): Promise<string> => made('/api/routines', 'routine', user, { agent, title: 'Report', prompt: 'Write it.', rule: DAILY });

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const db = (): TestDb['db'] => held.db;
  const servers: ServersApiDeps = { list: listed, add: refuse, addRemote: refuse, rename: refuse, remove: refuse, avatar: refuse, move: refuse, keys, access: accessReader(db) };
  const chats: ChatsApiDeps = { keys, db, seal: () => seal, signer: () => signer, now: () => now };
  const box = (): Promise<Response> => {
    started += 1;
    return Promise.resolve(Response.json({ turn: 'turn1', queued: false }));
  };
  routines = { ...chats, mint: () => 'head.body.sig', fetch: box, localFetch: box };
  ({ server, base } = await serve(
    (req, res) =>
      handleRolesApiRequest(req, res, { keys, db, now: () => START }) ||
      handleRemoteAgentsRequest(req, res, { keys, db, now: () => now, seal: () => seal }) ||
      handleRoutinesRequest(req, res, routines) ||
      handleChatsApiRequest(req, res, chats) ||
      handleServersApiRequest(req, res, servers),
  ));
}, PGLITE_START_MS);

beforeEach(async () => {
  now = START;
  started = 0;
  await held.reset();
  await held.client.exec('TRUNCATE chats, routines CASCADE');
  people = await seedPeople(held.db, TEST_OWNER);
  await everyoneRole(held.db, TEST_STRANGER);
  for (const id of Object.values(IDS)) await addAgent(held.db, id, TEST_OWNER);
  await addRemoteAgent(held.db, REMOTE, TEST_OWNER);
  await addAgent(held.db, THEIRS, TEST_STRANGER);
  await shareFour(held.db, TEST_OWNER, people, 'agent', IDS);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('who sees an agent', () => {
  test('a member lists only the agents they may use, with a server or not; an admin lists them all', async () => {
    for (const user of EVERYBODY) {
      const expected = user === BOSS ? [...expectedFor(user, IDS), REMOTE].sort() : expectedFor(user, IDS);
      expect([user, ids(await call('GET', '/api/servers', user), 'servers')]).toEqual([user, expected]);
      expect([user, await agentsReached(held.db, TEST_OWNER, user)]).toEqual([user, expected]);
    }
    await grant(held.db, TEST_OWNER, { kind: 'agent', id: REMOTE }, people.everyone);
    expect(ids(await call('GET', '/api/servers', PLAIN), 'servers')).toEqual([IDS.open, REMOTE].sort());
    expect(await usersReachingAgents(held.db, TEST_OWNER, [IDS.role], [...EVERYBODY, 'user_01NOBODY'])).toEqual(new Set([BOSS, SALES]));
  });

  test('an agent a member may not use is not found by any change to it, and nothing runs', async () => {
    for (const [method, path, body] of [['PUT', `/api/servers/${IDS.hidden}`, { name: 'Mine' }], ['DELETE', `/api/servers/${IDS.hidden}`, undefined], ['PUT', `/api/servers/${IDS.hidden}/avatar`, {}]] as const) {
      const res = await call(method, path, PLAIN, body);
      expect([method, path, res.status]).toEqual([method, path, 404]);
    }
    for (const section of ['tokens', 'approvals']) expect([section, (await call('GET', `/api/agents/${REMOTE}/${section}`, PLAIN)).status, (await call('GET', `/api/agents/${REMOTE}/${section}`, BOSS)).status]).toEqual([section, 404, 200]);
  });

  test('its machine and its own memory collection need the agent too', async () => {
    await ownCollections(held.db, TEST_OWNER, START);
    for (const kind of ['machine', 'memory'] as const) for (const id of [IDS.open, IDS.hidden]) await grant(held.db, TEST_OWNER, { kind, id }, people.everyone);
    const mine = await accessOf(held.db, sessionOf(PLAIN));
    expect([mayMachine(mine, IDS.open), mayStore(mine, IDS.open), mayMachine(mine, IDS.hidden), mayStore(mine, IDS.hidden)]).toEqual([true, true, false, false]);
  });
});

describe('the Access tab', () => {
  test('only an admin reads or changes it, on an agent of the organization, with a server or not', async () => {
    expect((await share(IDS.hidden, PLAIN)).status).toBe(403);
    expect((await call('GET', `/api/grants/agent/${IDS.open}`, PLAIN)).status).toBe(403);
    for (const id of [IDS.hidden, REMOTE]) {
      expect((await call('GET', `/api/grants/agent/${id}`, BOSS)).body).toEqual({ grants: [], blocked: [] });
      expect((await share(id, BOSS)).body.grants).toEqual([{ subject: people.direct, policy: null, createdAt: START }]);
      expect(ids(await call('GET', '/api/servers', DIRECT), 'servers')).toContain(id);
      expect((await unshare(id)).body).toEqual({ grants: [], blocked: [] });
      expect(ids(await call('GET', '/api/servers', DIRECT), 'servers')).not.toContain(id);
    }
    for (const id of [THEIRS, 'agent000008']) expect([id, (await share(id, BOSS)).status]).toEqual([id, 404]);
  });

  test('an agent that leaves its organization, or is deleted, is shared with nobody', async () => {
    const left = async (id: string): Promise<number> => (await held.db.select({ id: itemGrants.id }).from(itemGrants).where(eq(itemGrants.agent, id))).length;
    expect([await left(IDS.open), await left(IDS.role)]).toEqual([1, 1]);
    await leaveOrganization(held.db, IDS.open);
    await held.db.delete(agents).where(eq(agents.id, IDS.role));
    expect([await left(IDS.open), await left(IDS.role), await left(IDS.own)]).toEqual([0, 0, 1]);
  });
});

describe('chats with an agent', () => {
  test('nobody starts one, private or not, with an agent they may not use', async () => {
    for (const path of ['/api/chats', '/api/chats/ephemeral']) {
      const status = async (agent: string, user: string): Promise<number> => (await call('POST', path, user, { agent, text: 'Hello' })).status;
      expect([path, await status(IDS.hidden, PLAIN), await status(IDS.hidden, BOSS), await status(IDS.open, PLAIN)]).toEqual([path, 404, 200, 200]);
    }
  });

  test('they close when the access goes, for the person who started them too, and come back with it', async () => {
    const chat = await startChat(DIRECT, IDS.own);
    const seen = async (): Promise<unknown[]> => [ids(await call('GET', '/api/chats', DIRECT), 'chats'), (await call('GET', `/api/chats/${chat}`, DIRECT)).status, (await call('POST', `/api/chats/${chat}/messages`, DIRECT, { text: 'More' })).status];
    expect(await seen()).toEqual([[chat], 200, 200]);
    await unshare(IDS.own);
    expect(await seen()).toEqual([[], 404, 404]);
    await share(IDS.own, BOSS);
    expect((await seen()).slice(0, 2)).toEqual([[chat], 200]);
  });

  test('a person without the agent cannot be added, and one open to the organization stays closed to them', async () => {
    const res = await call('POST', '/api/chats', SALES, { agent: IDS.role, text: 'Hello', members: [PLAIN] });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('No access to this agent');
    const chat = await startChat(SALES, IDS.role);
    expect((await call('PATCH', `/api/chats/${chat}`, SALES, { members: [DIRECT] })).status).toBe(403);
    expect((await call('PATCH', `/api/chats/${chat}`, SALES, { members: [BOSS] })).status).toBe(200);
    await held.db.execute(sql`UPDATE chats SET shared = 'organization' WHERE id = ${chat}`);
    expect((await call('GET', `/api/chats/${chat}`, PLAIN)).status).toBe(404);
    expect(ids(await call('GET', '/api/chats', PLAIN), 'chats')).toEqual([]);
    expect((await call('GET', `/api/chats/${chat}`, BOSS)).status).toBe(200);
  });
});

describe('routines of an agent', () => {
  test('they are made and seen only by people who may use it', async () => {
    expect((await call('POST', '/api/routines', PLAIN, { agent: IDS.hidden, title: 'Report', prompt: 'Write it.', rule: DAILY })).status).toBe(404);
    const id = await addRoutine(DIRECT, IDS.own);
    const seen = async (user: string): Promise<unknown[]> => [ids(await call('GET', '/api/routines', user), 'routines'), (await call('GET', `/api/routines/${id}`, user)).status];
    expect(await seen(DIRECT)).toEqual([[id], 200]);
    expect(await seen(BOSS)).toEqual([[id], 200]);
    expect(await seen(PLAIN)).toEqual([[], 404]);
  });

  test('one whose maker lost the agent pauses instead of running, and an admin is told why', async () => {
    const id = await addRoutine(DIRECT, IDS.own);
    await unshare(IDS.own);
    now = START + 48 * 3_600_000;
    await runDue(routines);
    expect(started).toBe(0);
    expect((await routinesOf(held.db, TEST_OWNER)).map((row) => row.paused)).toEqual(['no_access']);
    const res = await call('POST', `/api/routines/${id}/run`, BOSS);
    expect([res.status, res.body.error]).toEqual([409, 'The person who made this routine no longer has access to its agent, so it cannot run.']);
    expect(started).toBe(0);
  });
});
