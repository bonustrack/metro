import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { admit, stillIn } from '../src/auth/operator.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { handleSharedChatsRequest, OPEN_READS_PER_SECOND } from '../src/chats/shared.ts';
import { accountId } from '../src/db/account-ids.ts';
import { CHAT_GUESTS_MAX, isGuestSomewhere } from '../src/db/chat-seats.ts';
import { userStore } from '../src/db/users.ts';
import { everyoneRole, openAgents } from './everyone-fixture.ts';
import { bearer, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { enrolled } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const DAVE = 'user_01DAVE';
const AGENT = 'agent000001';
const GUEST_EMAIL = 'gina@outside.example';

let held: TestDb;
let server: Server;
let base = '';
let now = Date.parse('2026-12-17T09:00:00.000Z');
const seal = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

interface Who {
  sub: string;
  org?: string | null;
  role?: string;
}

const ADMIN: Who = { sub: ALICE, role: 'admin' };
const MEMBER: Who = { sub: BOB };

async function call(method: string, path: string, body?: unknown, who: Who | null = ADMIN): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (who !== null) {
    const org = who.org === undefined ? TEST_OWNER : who.org;
    headers.authorization = await bearer({ sub: who.sub, ...(org === null ? { org_id: undefined, role: undefined } : { org_id: org, role: who.role ?? 'member' }) });
  }
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function start(who: Who = ADMIN): Promise<string> {
  const res = await call('POST', '/api/chats', { agent: AGENT, text: 'Hello, the secret plan' }, who);
  expect(res.status).toBe(200);
  return (res.body.chat as { id: string }).id;
}

const chatOf = (answer: Answer): Record<string, unknown> => answer.body.chat as Record<string, unknown>;

const userOf = async (email: string): Promise<string> => {
  const rows = (await held.client.query('SELECT id FROM users WHERE email = $1', [email])).rows as { id: string }[];
  return rows[0]?.id ?? '';
};

const kinds = async (chat: string): Promise<unknown[]> =>
  ((await call('GET', `/api/chats/${chat}?events=1`)).body.messages as { role: string; event?: unknown }[]).filter((m) => m.role === 'event').map((m) => m.event);

async function invite(chat: string, access = 'read', email = GUEST_EMAIL): Promise<Who> {
  now += 1000;
  expect((await call('PATCH', `/api/chats/${chat}`, { guests: [{ email, access }] })).status).toBe(200);
  return { sub: await userOf(email), org: null };
}

async function signIn(user: string): Promise<void> {
  await held.db.execute(sql`UPDATE users SET name = 'Gina Guest', picture = 'https://pictures.example/gina.png', last_login_at = ${new Date(now + 60_000).toISOString()} WHERE id = ${user}`);
}

async function role(name: string, members: string[], org = TEST_OWNER): Promise<string> {
  const id = accountId('role');
  await held.db.execute(sql`INSERT INTO roles (id, owner, name, created_by, created_at, updated_at) VALUES (${id}, ${org}, ${name}, ${ALICE}, 0, 0)`);
  for (const user of members) await held.db.execute(sql`INSERT INTO role_members (role, membership, added_by, added_at) SELECT ${id}, id, ${ALICE}, 0 FROM memberships WHERE user_id = ${user} AND organization = ${org}`);
  return id;
}

const claimsOf = (ticket: unknown): Record<string, unknown> => JSON.parse(Buffer.from(String(ticket).split('.')[1] ?? '', 'base64url').toString()) as Record<string, unknown>;

const listed = async (who: Who): Promise<unknown[]> => (await call('GET', '/api/chats', undefined, who)).body.chats as unknown[];

const searchable = async (who: Who): Promise<string[]> => ((await call('GET', '/api/chats/titles', undefined, who)).body.chats as { id: string }[]).map((chat) => chat.id).sort();

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  ({ server, base } = await serve((req, res) => handleSharedChatsRequest(req, res, chats) || handleChatsApiRequest(req, res, chats)));
}, PGLITE_START_MS);

beforeEach(async () => {
  now = Date.parse('2026-12-17T09:00:00.000Z');
  await held.reset();
  await held.client.exec('TRUNCATE chat_tags, chats CASCADE');
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (${org}, ${`Org ${org.slice(-4)}`}, ${org.toLowerCase()}, 'now', 'now')`);
  for (const [user, name, org, role] of [[ALICE, 'Alice', TEST_OWNER, 'admin'], [BOB, 'Bob', TEST_OWNER, 'member'], [CAROL, 'Carol', TEST_OWNER, 'member'], [DAVE, 'Dave', TEST_STRANGER, 'admin']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${String(name).toLowerCase()}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${org}, ${user}, ${role}, 0, 0)`);
  }
  await enrolled(held.db, AGENT, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('a person added to read only', () => {
  test('reads, pins and keeps their place, but sends nothing, changes no tag and gets only a watch ticket for the agent’s server', async () => {
    const chat = await start();
    const saved = await call('PATCH', `/api/chats/${chat}`, { members: [BOB, CAROL], readers: [BOB] });
    expect(chatOf(saved)).toMatchObject({ members: [BOB, CAROL], readers: [BOB], access: 'write' });
    const read = await call('GET', `/api/chats/${chat}`, undefined, MEMBER);
    expect(read.status).toBe(200);
    expect(chatOf(read)).toMatchObject({ access: 'read', manage: false, share: false });
    expect(read.body.ticket).toBe('');
    expect(claimsOf(read.body.watch)).toMatchObject({ act: 'watch', sub: BOB, chat, org: TEST_OWNER, agent: AGENT, group: true });
    expect(claimsOf(read.body.watch)).not.toHaveProperty('msg');
    const same = await call('GET', `/api/chats/${chat}?known=${String(read.body.rev)}`, undefined, MEMBER);
    expect(Object.keys(same.body).sort()).toEqual(['place', 'rev', 'same', 'ticket', 'watch']);
    expect(same.body.ticket).toBe('');
    expect(claimsOf(same.body.watch)).toMatchObject({ act: 'watch', sub: BOB, chat });
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'let me in' }, MEMBER)).status).toBe(403);
    expect((await call('PUT', `/api/chats/${chat}/tags`, { status: 'Done' }, MEMBER)).status).toBe(403);
    const fresh = await call('POST', `/api/chats/${chat}/ticket`, undefined, MEMBER);
    expect(fresh.status).toBe(200);
    expect(fresh.body.ticket).toBe('');
    expect(claimsOf(fresh.body.watch)).toMatchObject({ act: 'watch', sub: BOB, chat });
    const first = (read.body.messages as { id: string }[])[0]?.id ?? '';
    expect((await call('POST', `/api/chats/${chat}/messages/${first}/ticket`, undefined, MEMBER)).status).toBe(403);
    expect((await call('PUT', `/api/chats/${chat}/pin`, undefined, MEMBER)).status).toBe(200);
    expect((await call('PUT', `/api/chats/${chat}/place`, { message: first }, MEMBER)).status).toBe(200);
    expect((await held.client.query("SELECT 1 FROM chat_messages WHERE role = 'user'")).rows).toHaveLength(1);
    const writer = await call('GET', `/api/chats/${chat}`, undefined, { sub: CAROL });
    expect(chatOf(writer).access).toBe('write');
    expect(claimsOf(writer.body.ticket)).toMatchObject({ act: 'view', sub: CAROL });
    expect(writer.body.watch).toBeUndefined();
    const writerTicket = await call('POST', `/api/chats/${chat}/ticket`, undefined, { sub: CAROL });
    expect(Object.keys(writerTicket.body)).toEqual(['ticket']);
    expect((await call('GET', '/api/chats', undefined, MEMBER)).body.chats).toMatchObject([{ id: chat, access: 'read' }]);
  });

  test('a save that names only the members keeps who reads only, and a change of access leaves a line', async () => {
    const chat = await start();
    await call('PATCH', `/api/chats/${chat}`, { members: [BOB], readers: [BOB] });
    expect(chatOf(await call('PATCH', `/api/chats/${chat}`, { members: [BOB, CAROL] }))).toMatchObject({ members: [BOB, CAROL], readers: [BOB] });
    expect(chatOf(await call('PATCH', `/api/chats/${chat}`, { readers: [CAROL] }))).toMatchObject({ members: [BOB, CAROL], readers: [CAROL] });
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'now I write' }, MEMBER)).status).toBe(200);
    expect(await kinds(chat)).toEqual([
      { kind: 'members', added: [BOB], removed: [] },
      { kind: 'members', added: [CAROL], removed: [] },
      { kind: 'access', readers: [CAROL], writers: [BOB] },
    ]);
    expect((await call('PATCH', `/api/chats/${chat}`, { readers: 'bob' })).status).toBe(400);
  });

  test('everyone writes in a chat open to the organization, and its starter always writes', async () => {
    const chat = await start(MEMBER);
    await call('PATCH', `/api/chats/${chat}`, { members: [CAROL], readers: [CAROL, BOB] }, MEMBER);
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).access).toBe('write');
    await call('PATCH', `/api/chats/${chat}`, { shared: 'organization' }, MEMBER);
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'open to all' }, { sub: CAROL })).status).toBe(200);
  });
});

describe('a chat shared with a role, and the access of the whole organization', () => {
  test('the people of a role read or write it, others do not see it, and each change leaves a line', async () => {
    const chat = await start();
    const sales = await role('Sales', [BOB]);
    const saved = await call('PATCH', `/api/chats/${chat}`, { roles: [{ id: sales, access: 'read' }] });
    expect(chatOf(saved)).toMatchObject({ shared: 'private', roles: [{ id: sales, name: 'Sales', access: 'read' }], members: [] });
    expect(await listed(MEMBER)).toMatchObject([{ id: chat, access: 'read' }]);
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, MEMBER))).toMatchObject({ access: 'read', manage: false, roles: [{ name: 'Sales' }] });
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'let me in' }, MEMBER)).status).toBe(403);
    expect(await listed({ sub: CAROL })).toEqual([]);
    expect((await call('GET', `/api/chats/${chat}`, undefined, { sub: CAROL })).status).toBe(404);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, MEMBER)).body).toEqual({ member: true });
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, { sub: CAROL })).status).toBe(404);
    await call('PATCH', `/api/chats/${chat}`, { roles: [{ id: sales, access: 'write' }] });
    const sent = await call('POST', `/api/chats/${chat}/messages`, { text: 'now I write' }, MEMBER);
    expect(sent.status).toBe(200);
    expect(sent.body.ticket).not.toBe('');
    await call('PATCH', `/api/chats/${chat}`, { roles: [] });
    expect((await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).status).toBe(404);
    expect(await kinds(chat)).toEqual([
      { kind: 'roles', readers: ['Sales'], writers: [], removed: [] },
      { kind: 'roles', readers: [], writers: ['Sales'], removed: [] },
      { kind: 'roles', readers: [], writers: [], removed: ['Sales'] },
    ]);
  });

  test('a role list is checked: its shape, its size, a role of this organization, never Everyone', async () => {
    const chat = await start();
    const sales = await role('Sales', [BOB]);
    const theirs = await role('Theirs', [DAVE], TEST_STRANGER);
    const everyone = await everyoneRole(held.db, TEST_OWNER);
    const many = Array.from({ length: 21 }, () => ({ id: sales, access: 'read' }));
    const bad = [{ roles: 'sales' }, { roles: [sales] }, { roles: [{ id: sales }] }, { roles: [{ id: sales, access: 'admin' }] }, { roles: [{ id: 'role_nope', access: 'read' }] }, { roles: [{ id: theirs, access: 'read' }] }, { roles: [{ id: everyone, access: 'read' }] }, { roles: many }, { orgAccess: 'admin' }];
    for (const body of bad) expect((await call('PATCH', `/api/chats/${chat}`, body)).status).toBe(400);
    expect((await held.client.query('SELECT 1 FROM chat_roles')).rows).toHaveLength(0);
    const mine = await start(MEMBER);
    expect((await call('PATCH', `/api/chats/${mine}`, { roles: [{ id: sales, access: 'read' }] }, { sub: CAROL })).status).toBe(404);
    await call('PATCH', `/api/chats/${mine}`, { members: [CAROL] }, MEMBER);
    expect((await call('PATCH', `/api/chats/${mine}`, { roles: [{ id: sales, access: 'read' }] }, { sub: CAROL })).status).toBe(403);
    expect((await call('PATCH', `/api/chats/${mine}`, { roles: [{ id: sales, access: 'read' }] }, MEMBER)).status).toBe(200);
  });

  test('the highest access wins between a person, their roles and the organization', async () => {
    const chat = await start();
    const sales = await role('Sales', [BOB]);
    await call('PATCH', `/api/chats/${chat}`, { members: [BOB], readers: [BOB], roles: [{ id: sales, access: 'write' }] });
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).access).toBe('write');
    await call('PATCH', `/api/chats/${chat}`, { roles: [{ id: sales, access: 'read' }], members: [BOB, CAROL], readers: [BOB] });
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).access).toBe('read');
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, { sub: CAROL })).access).toBe('write');
    await call('PATCH', `/api/chats/${chat}`, { shared: 'organization', orgAccess: 'read', members: [CAROL], roles: [] });
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, MEMBER))).toMatchObject({ access: 'read', shared: 'organization', orgAccess: 'read' });
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'let me in' }, MEMBER)).status).toBe(403);
    expect((await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).body.ticket).toBe('');
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'I was added to write' }, { sub: CAROL })).status).toBe(200);
    await call('PATCH', `/api/chats/${chat}`, { orgAccess: 'write' });
    expect((await call('POST', `/api/chats/${chat}/messages`, { text: 'now everyone writes' }, MEMBER)).status).toBe(200);
    await call('PATCH', `/api/chats/${chat}`, { shared: 'private' });
    expect((await kinds(chat)).filter((event) => (event as { kind: string }).kind === 'shared')).toEqual([
      { kind: 'shared', shared: 'organization', access: 'read' },
      { kind: 'shared', shared: 'organization' },
      { kind: 'shared', shared: 'private' },
    ]);
  });

  test('leaving a role, or the role being deleted, closes the chat at once', async () => {
    const chat = await start();
    const sales = await role('Sales', [BOB, CAROL]);
    await call('PATCH', `/api/chats/${chat}`, { roles: [{ id: sales, access: 'write' }] });
    expect((await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).status).toBe(200);
    await held.db.execute(sql`DELETE FROM role_members WHERE role = ${sales} AND membership IN (SELECT id FROM memberships WHERE user_id = ${BOB})`);
    expect((await call('GET', `/api/chats/${chat}`, undefined, MEMBER)).status).toBe(404);
    expect(await listed(MEMBER)).toEqual([]);
    expect((await call('GET', `/api/chats/${chat}`, undefined, { sub: CAROL })).status).toBe(200);
    await held.db.execute(sql`DELETE FROM roles WHERE id = ${sales}`);
    expect((await call('GET', `/api/chats/${chat}`, undefined, { sub: CAROL })).status).toBe(404);
    expect(chatOf(await call('GET', `/api/chats/${chat}`)).roles).toEqual([]);
  });

  test('a role of the same name in another organization opens nothing, and people outside never see the roles', async () => {
    const chat = await start();
    const sales = await role('Sales', [BOB]);
    await role('Sales', [DAVE], TEST_STRANGER);
    await call('PATCH', `/api/chats/${chat}`, { roles: [{ id: sales, access: 'write' }], public: true });
    expect((await call('GET', `/api/chats/${chat}`, undefined, { sub: DAVE, org: TEST_STRANGER, role: 'admin' })).status).toBe(404);
    const guest = await invite(chat);
    for (const who of [guest, null]) {
      const page = await call('GET', `/api/shared/chats/${chat}`, undefined, who);
      expect(chatOf(page)).toMatchObject({ roles: [], members: [], shared: 'private', orgAccess: 'write' });
      expect(JSON.stringify(page.body)).not.toContain('Sales');
    }
  });
});

describe('the chats a person can search', () => {
  test('are exactly the chats of their list: their own, one shared with the organization, and one shared with them or a role', async () => {
    const own = await start(MEMBER);
    const [hidden, open, added, viaRole] = [await start(), await start(), await start(), await start()];
    const sales = await role('Sales', [BOB]);
    await call('PATCH', `/api/chats/${open}`, { shared: 'organization' });
    await call('PATCH', `/api/chats/${added}`, { members: [BOB], readers: [BOB] });
    await call('PATCH', `/api/chats/${viaRole}`, { roles: [{ id: sales, access: 'read' }] });
    expect(await searchable(MEMBER)).toEqual([own, open, added, viaRole].sort());
    expect(await searchable(ADMIN)).toEqual([hidden, open, added, viaRole].sort());
    expect(await searchable({ sub: CAROL, role: 'admin' })).toEqual([open]);
    for (const who of [ADMIN, MEMBER, { sub: CAROL }]) expect(await searchable(who)).toEqual(((await listed(who)) as { id: string }[]).map((chat) => chat.id).sort());
    await call('PATCH', `/api/chats/${added}`, { members: [] });
    await held.db.execute(sql`DELETE FROM roles WHERE id = ${sales}`);
    expect(await searchable(MEMBER)).toEqual([own, open].sort());
  });

  test('never reach another organization, a guest or a person who is not signed in', async () => {
    const chat = await start();
    await call('PATCH', `/api/chats/${chat}`, { shared: 'organization', public: true });
    const guest = await invite(chat, 'write');
    await call('PATCH', `/api/chats/${chat}`, { guests: [{ email: GUEST_EMAIL, access: 'write' }, { email: 'dave@example.com', access: 'write' }] });
    expect(await searchable({ sub: DAVE, org: TEST_STRANGER, role: 'admin' })).toEqual([]);
    for (const who of [guest, null]) expect((await call('GET', '/api/chats/titles', undefined, who)).status).toBe(401);
  });
});

describe('sharing outside the organization', () => {
  test('only an admin adds a guest or makes a chat public, never the starter alone', async () => {
    const chat = await start(MEMBER);
    expect((await call('PATCH', `/api/chats/${chat}`, { guests: [{ email: GUEST_EMAIL, access: 'read' }] }, MEMBER)).status).toBe(403);
    expect((await call('PATCH', `/api/chats/${chat}`, { public: true }, MEMBER)).status).toBe(403);
    expect((await call('PATCH', `/api/chats/${chat}`, { guests: [] }, MEMBER)).status).toBe(403);
    expect((await held.client.query('SELECT 1 FROM chat_members')).rows).toHaveLength(0);
    expect((await held.client.query('SELECT 1 FROM chats WHERE public')).rows).toHaveLength(0);
    expect(await userOf(GUEST_EMAIL)).toBe('');
    await call('PATCH', `/api/chats/${chat}`, { shared: 'organization' }, MEMBER);
    expect((await call('PATCH', `/api/chats/${chat}`, { public: true, guests: [{ email: GUEST_EMAIL, access: 'write' }] })).status).toBe(200);
    expect(chatOf(await call('GET', `/api/chats/${chat}`, undefined, MEMBER))).toMatchObject({ public: true, share: false, guests: [{ email: GUEST_EMAIL, access: 'write' }] });
  });

  test('a guest list is checked: its shape, its size, a plain address, and nobody who is already in the organization', async () => {
    const chat = await start();
    const bad = [{ guests: 'gina' }, { guests: [{ email: GUEST_EMAIL }] }, { guests: [{ email: GUEST_EMAIL, access: 'admin' }] }, { guests: [{ email: 'not an address', access: 'read' }] }, { guests: [{ email: 'bob@example.com', access: 'read' }] }, { guests: [{ email: 'ALICE@example.com', access: 'read' }] }, { public: 'yes' }];
    for (const body of bad) expect((await call('PATCH', `/api/chats/${chat}`, body)).status).toBe(400);
    const many = Array.from({ length: CHAT_GUESTS_MAX + 1 }, (_, n) => ({ email: `g${String(n)}@outside.example`, access: 'read' }));
    expect((await call('PATCH', `/api/chats/${chat}`, { guests: many })).status).toBe(400);
    expect((await held.client.query('SELECT 1 FROM chat_members')).rows).toHaveLength(0);
    expect((await call('PATCH', `/api/chats/${chat}`, { guests: many.slice(1) })).status).toBe(200);
    expect((await held.client.query('SELECT 1 FROM chat_members WHERE guest')).rows).toHaveLength(CHAT_GUESTS_MAX);
  });

  test('a guest opens only that chat, with no sign-in inside the organization, and sees no email, cost, tag or ticket', async () => {
    const chat = await start();
    const other = await start();
    await call('PUT', `/api/chats/${chat}/tags`, { project: 'Secret project' });
    await call('PATCH', `/api/chats/${chat}`, { members: [BOB, CAROL], readers: [CAROL] });
    await call('PATCH', `/api/chats/${chat}`, { guests: [{ email: 'other@outside.example', access: 'read' }, { email: GUEST_EMAIL, access: 'read' }] });
    const guest: Who = { sub: await userOf(GUEST_EMAIL), org: null };
    const stranger = await userOf('other@outside.example');
    await signIn(guest.sub);
    const page = await call('GET', `/api/shared/chats/${chat}`, undefined, guest);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ viewer: 'guest', ticket: '', spend: null, models: [], organization: 'Org 0000', agent: { id: AGENT, host: expect.any(String) as string } });
    expect(claimsOf(page.body.watch)).toMatchObject({ act: 'watch', sub: guest.sub, chat, org: TEST_OWNER, agent: AGENT, guest: true, aguest: true });
    expect(claimsOf(page.body.watch).admin).toBeUndefined();
    expect(chatOf(page)).toMatchObject({ access: 'read', manage: false, share: false, shared: 'private', members: [], readers: [], guests: [], tags: { project: null, status: null, labels: [] } });
    expect((page.body.people as { id: string }[]).map((person) => person.id).sort()).toEqual([ALICE, guest.sub].sort());
    const shown = JSON.stringify({ ...page.body, watch: '', rev: '' });
    for (const hidden of [BOB, CAROL, stranger, 'Bob', 'Carol', 'outside.example', '@example.com', 'Secret project']) expect(shown).not.toContain(hidden);
    expect((page.body.messages as { text: string | null }[])[0]?.text).toBe('Hello, the secret plan');
    expect((page.body.messages as { role: string }[]).map((m) => m.role)).toEqual(['user']);
    expect((await call('GET', `/api/shared/chats/${other}`, undefined, guest)).status).toBe(404);
    expect((await call('GET', '/api/shared/chats', undefined, guest)).body.chats).toMatchObject([{ id: chat, access: 'read', organization: 'Org 0000' }]);
    for (const [method, path] of [['GET', '/api/chats'], ['GET', `/api/chats/${chat}`], ['POST', `/api/chats/${chat}/messages`], ['PATCH', `/api/chats/${chat}`], ['GET', '/api/chat-tags']] as const) expect((await call(method, path, method === 'GET' ? undefined : { text: 'hi', public: true }, guest)).status).toBe(401);
    expect((page.body.messages as { model?: unknown }[]).every((m) => m.model === null)).toBe(true);
    expect((await fetch(`${base}/api/shared/chats/${chat}/place`, { method: 'PUT', body: '{}' })).status).toBe(404);
    expect((await held.client.query('SELECT 1 FROM chat_reads WHERE user_id = $1', [guest.sub])).rows).toHaveLength(0);
  });

  test('a guest who is an admin somewhere else is still only a guest here', async () => {
    const chat = await start();
    await call('PATCH', `/api/chats/${chat}`, { guests: [{ email: 'dave@example.com', access: 'write' }] });
    const dave: Who = { sub: DAVE, org: TEST_STRANGER, role: 'admin' };
    const page = await call('GET', `/api/shared/chats/${chat}`, undefined, dave);
    expect(chatOf(page)).toMatchObject({ access: 'write', manage: false, share: false });
    expect(claimsOf(page.body.ticket)).toMatchObject({ act: 'view', sub: DAVE, org: TEST_OWNER, guest: true });
    expect(claimsOf(page.body.ticket).admin).toBeUndefined();
    for (const [method, path, body] of [['GET', `/api/chats/${chat}`, undefined], ['PATCH', `/api/chats/${chat}`, { title: 'Taken', public: true }], ['DELETE', `/api/chats/${chat}`, undefined], ['POST', `/api/chats/${chat}/messages`, { text: 'hi' }], ['PUT', `/api/chats/${chat}/tags`, { status: 'Done' }]] as const)
      expect((await call(method, path, body, dave)).status).toBe(404);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${DAVE}, 'admin', 0, 0)`);
    expect((await call('GET', `/api/chats/${chat}`, undefined, { sub: DAVE, org: TEST_OWNER, role: 'admin' })).status).toBe(200);
  });

  test('removing a guest closes the chat for them at once, and a member who left the organization is no guest', async () => {
    const chat = await start();
    const guest = await invite(chat);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, guest)).status).toBe(200);
    expect(await isGuestSomewhere(held.db, guest.sub)).toBe(true);
    await call('PATCH', `/api/chats/${chat}`, { guests: [], members: [BOB] });
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, guest)).status).toBe(404);
    expect((await call('GET', '/api/shared/chats', undefined, guest)).body.chats).toEqual([]);
    expect(await isGuestSomewhere(held.db, guest.sub)).toBe(false);
    await held.db.execute(sql`DELETE FROM memberships WHERE user_id = ${BOB}`);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, { sub: BOB, org: null })).status).toBe(404);
    expect(await isGuestSomewhere(held.db, BOB)).toBe(false);
  });

  test('a guest’s name and picture stay hidden from the organization until they sign in after being added', async () => {
    await held.db.execute(sql`INSERT INTO users (id, name, email, picture, last_login_at, updated_at) VALUES ('user_01GINA', 'Gina Elsewhere', ${GUEST_EMAIL}, 'https://pictures.example/old.png', ${new Date(now - 86_400_000).toISOString()}, 'now')`);
    const chat = await start();
    const guest = await invite(chat);
    expect(guest.sub).toBe('user_01GINA');
    const gina = async (): Promise<unknown> => ((await call('GET', `/api/chats/${chat}`)).body.people as { id: string }[]).find((person) => person.id === guest.sub);
    expect(await gina()).toEqual({ id: guest.sub, name: null, email: GUEST_EMAIL, picture: null });
    await signIn(guest.sub);
    expect(await gina()).toEqual({ id: guest.sub, name: 'Gina Guest', email: GUEST_EMAIL, picture: 'https://pictures.example/gina.png' });
  });

  test('a guest who can write sends text through the shared routes, with tickets that say guest and never admin', async () => {
    const chat = await start();
    const guest = await invite(chat, 'write');
    const page = await call('GET', `/api/shared/chats/${chat}`, undefined, guest);
    expect(page.body.agent).toMatchObject({ id: AGENT, host: expect.any(String) as string });
    expect(claimsOf(page.body.ticket)).toMatchObject({ act: 'view', sub: guest.sub, chat, org: TEST_OWNER, agent: AGENT, guest: true, aguest: true });
    expect(page.body.watch).toBeUndefined();
    const sent = await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'Hello from outside, @Bob', model: { provider: 'anthropic', model: 'claude' } }, guest);
    expect(sent.status).toBe(200);
    const message = sent.body.message as { id: string; author: string; role: string; model?: unknown; mentions?: unknown[] };
    expect(message).toMatchObject({ author: guest.sub, role: 'user', text: 'Hello from outside, @Bob' });
    expect(message.model ?? null).toBeNull();
    expect(message.mentions ?? []).toEqual([]);
    expect(claimsOf(sent.body.ticket)).toMatchObject({ act: 'send', sub: guest.sub, msg: message.id, email: GUEST_EMAIL, guest: true, aguest: true });
    expect(claimsOf(sent.body.ticket).admin).toBeUndefined();
    expect(claimsOf((await call('POST', `/api/shared/chats/${chat}/ticket`, undefined, guest)).body.ticket)).toMatchObject({ act: 'view', guest: true });
    expect(claimsOf((await call('POST', `/api/shared/chats/${chat}/messages/${message.id}/ticket`, undefined, guest)).body.ticket)).toMatchObject({ act: 'send', msg: message.id, guest: true, aguest: true });
    const inside = (await call('GET', `/api/chats/${chat}`)).body.messages as { id: string; author: string; text: string }[];
    expect(inside.at(-1)).toMatchObject({ id: message.id, author: guest.sub, text: 'Hello from outside, @Bob' });
    const again = claimsOf((await call('POST', `/api/chats/${chat}/messages/${message.id}/ticket`)).body.ticket);
    expect(again).toMatchObject({ sub: ALICE, author: guest.sub, aguest: true, email: GUEST_EMAIL });
    expect(again.guest).toBeUndefined();
    expect(again.admin).toBeUndefined();
    const own = claimsOf((await call('POST', `/api/chats/${chat}/messages`, { text: 'From inside' })).body.ticket);
    expect(own).toMatchObject({ sub: ALICE, admin: true });
    expect([own.guest, own.aguest]).toEqual([undefined, undefined]);
  });

  test('a guest sends no file, sends nobody else’s message again, and writes only with write access to that chat', async () => {
    const chat = await start();
    const other = await start();
    const guest = await invite(chat, 'write');
    const first = ((await call('GET', `/api/chats/${chat}`)).body.messages as { id: string }[])[0]?.id ?? '';
    expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'A file', files: [{ name: 'a.txt', type: 'text/plain', size: 3 }] }, guest)).status).toBe(400);
    expect(await call('POST', `/api/shared/chats/${chat}/messages/${first}/ticket`, undefined, guest)).toMatchObject({ status: 403 });
    expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: '' }, guest)).status).toBe(400);
    for (const path of [`/api/shared/chats/${other}/messages`, `/api/shared/chats/${other}/ticket`, '/api/shared/chats/nosuchchat0/messages']) expect((await call('POST', path, { text: 'hi' }, guest)).status).toBe(404);
    for (const who of [MEMBER, ADMIN, { sub: DAVE, org: TEST_STRANGER, role: 'admin' }]) expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'hi' }, who)).status).toBe(404);
    expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'hi' }, null)).status).toBe(401);
    expect((await call('GET', `/api/shared/chats/${chat}/messages`, undefined, guest)).status).toBe(405);
    await call('PATCH', `/api/chats/${chat}`, { guests: [{ email: GUEST_EMAIL, access: 'read' }] });
    const page = await call('GET', `/api/shared/chats/${chat}`, undefined, guest);
    expect(page.body.ticket).toBe('');
    expect(claimsOf(page.body.watch)).toMatchObject({ act: 'watch', sub: guest.sub, guest: true });
    expect((page.body.agent as { host?: string }).host).toEqual(expect.any(String));
    expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'hi' }, guest)).status).toBe(403);
    const watch = await call('POST', `/api/shared/chats/${chat}/ticket`, undefined, guest);
    expect(watch.body.ticket).toBe('');
    expect(claimsOf(watch.body.watch)).toMatchObject({ act: 'watch', sub: guest.sub, guest: true });
    await call('PATCH', `/api/chats/${chat}`, { guests: [] });
    expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'hi' }, guest)).status).toBe(404);
    expect((await held.client.query('SELECT 1 FROM chat_messages WHERE author = $1', [guest.sub])).rows).toHaveLength(0);
  });

  test('a save of the members alone, as an older page sends it, keeps the guests', async () => {
    const chat = await start();
    await invite(chat, 'write');
    expect(chatOf(await call('PATCH', `/api/chats/${chat}`, { shared: 'private', members: [BOB] }))).toMatchObject({ members: [BOB], guests: [{ email: GUEST_EMAIL, access: 'write' }] });
    expect((await held.client.query('SELECT 1 FROM chat_members WHERE guest')).rows).toHaveLength(1);
    expect((await call('PATCH', `/api/chats/${chat}`, { members: [await userOf(GUEST_EMAIL)] })).status).toBe(400);
  });
});

describe('a public chat', () => {
  test('is read by anyone with the link, without a sign-in, and shows no email, member list, guest, cost or tag', async () => {
    const chat = await start();
    await call('PUT', `/api/chats/${chat}/tags`, { project: 'Secret project' });
    await call('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    await invite(chat);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, null)).status).toBe(404);
    expect((await call('PATCH', `/api/chats/${chat}`, { public: true })).status).toBe(200);
    const page = await call('GET', `/api/shared/chats/${chat}`, undefined, null);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ viewer: 'public', ticket: '', spend: null, models: [], place: null });
    expect(page.body.watch).toBeUndefined();
    expect((page.body.agent as { host?: string }).host).toBeUndefined();
    expect(chatOf(page)).toMatchObject({ public: true, access: 'read', manage: false, share: false, members: [], readers: [], guests: [], pinned: false });
    expect((page.body.messages as { text: string | null }[])[0]?.text).toBe('Hello, the secret plan');
    const text = JSON.stringify(page.body);
    for (const hidden of ['@example.com', GUEST_EMAIL, 'Secret project']) expect(text).not.toContain(hidden);
    expect((page.body.people as { name: string | null }[]).map((person) => person.name)).toEqual(['Alice']);
    expect((page.body.messages as { role: string }[]).map((m) => m.role)).toEqual(['user']);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, { sub: DAVE, org: TEST_STRANGER, role: 'admin' })).body.viewer).toBe('public');
    expect(await kinds(chat)).toContainEqual({ kind: 'public', on: true });
  });

  test('a member who can open the chat is sent to it inside the organization, another member is told nothing', async () => {
    const chat = await start();
    await call('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, MEMBER)).body).toEqual({ member: true });
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, { sub: CAROL })).status).toBe(404);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, { sub: BOB, org: TEST_STRANGER })).status).toBe(404);
    await call('PATCH', `/api/chats/${chat}`, { public: true });
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, MEMBER)).body).toEqual({ member: true });
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, { sub: CAROL })).body.viewer).toBe('public');
  });

  test('signed-out reads are capped per second, so a flood cannot use up the database', async () => {
    const chat = await start();
    await call('PATCH', `/api/chats/${chat}`, { public: true });
    now += 3_600_000;
    const answers = await Promise.all(Array.from({ length: OPEN_READS_PER_SECOND + 5 }, (_, n) => call('GET', `/api/shared/chats/${n % 2 === 0 ? chat : 'aaaaaaaaaaa'}`, undefined, null)));
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(5);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, MEMBER)).status).toBe(200);
    now += 1000;
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, null)).status).toBe(200);
  });

  test('is never written through the link, closes at once when switched off, and tells nothing about other chats', async () => {
    const chat = await start();
    const closed = await start();
    await call('PATCH', `/api/chats/${chat}`, { public: true });
    for (const [method, path] of [['POST', `/api/shared/chats/${chat}/messages`], ['POST', `/api/shared/chats/${chat}`], ['PATCH', `/api/shared/chats/${chat}`], ['DELETE', `/api/shared/chats/${chat}`]] as const) expect([401, 404, 405]).toContain((await call(method, path, { text: 'hi' }, null)).status);
    for (const who of [MEMBER, { sub: DAVE, org: TEST_STRANGER, role: 'admin' }, { sub: 'user_01NOBODY', org: null }]) expect((await call('POST', `/api/shared/chats/${chat}/messages`, { text: 'hi' }, who)).status).toBe(404);
    expect((await held.client.query("SELECT 1 FROM chat_messages WHERE chat = $1 AND role = 'user'", [chat])).rows).toHaveLength(1);
    for (const [method, path] of [['POST', `/api/chats/${chat}/messages`], ['PATCH', `/api/chats/${chat}`], ['GET', `/api/chats/${chat}`]] as const) expect((await call(method, path, method === 'GET' ? undefined : { text: 'hi' }, null)).status).toBe(401);
    expect((await held.client.query("SELECT 1 FROM chat_messages WHERE role = 'user'")).rows).toHaveLength(2);
    const unknown = await call('GET', '/api/shared/chats/aaaaaaaaaaa', undefined, null);
    const hidden = await call('GET', `/api/shared/chats/${closed}`, undefined, null);
    expect([unknown.status, hidden.status]).toEqual([404, 404]);
    expect(hidden.body).toEqual(unknown.body);
    expect((await fetch(`${base}/api/shared/chats/${chat}`, { headers: { authorization: 'Bearer not.a.token' } })).status).toBe(401);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, null)).status).toBe(200);
    expect((await call('PATCH', `/api/chats/${chat}`, { public: false })).status).toBe(200);
    expect((await call('GET', `/api/shared/chats/${chat}`, undefined, null)).status).toBe(404);
    expect(await kinds(chat)).toEqual([{ kind: 'public', on: true }, { kind: 'public', on: false }]);
  });
});

describe('who is let in at sign-in', () => {
  const login = (id: string): { id: string; email: string; name: null; picture: null; createdAt: null } => ({ id, email: GUEST_EMAIL, name: null, picture: null, createdAt: null });

  test('a guest of a chat signs in without an organization, and no longer once removed', async () => {
    const users = userStore(() => held.db);
    const chat = await start();
    const stranger = { user: login('user_01NOBODY'), organization: null, guest: () => isGuestSomewhere(held.db, 'user_01NOBODY') };
    await held.db.execute(sql`INSERT INTO users (id, email, updated_at) VALUES ('user_01NOBODY', 'nobody@outside.example', 'now')`);
    expect(await admit(users, stranger, 'login', new Date(now).toISOString())).toEqual({ kind: 'refused', reason: 'no-account' });
    const guest = await invite(chat);
    const arrival = { user: login(guest.sub), organization: null, guest: () => isGuestSomewhere(held.db, guest.sub) };
    expect(await admit(users, arrival, 'login', new Date(now).toISOString())).toEqual({ kind: 'in' });
    expect(await stillIn(users, arrival)).toBe(true);
    await call('PATCH', `/api/chats/${chat}`, { guests: [] });
    expect(await stillIn(users, arrival)).toBe(false);
    expect(await admit(users, arrival, 'login', new Date(now).toISOString())).toEqual({ kind: 'refused', reason: 'no-account' });
    await held.db.execute(sql`UPDATE users SET status = 'rejected' WHERE id = ${guest.sub}`);
    await invite(chat);
    expect(await admit(users, arrival, 'login', new Date(now).toISOString())).toEqual({ kind: 'refused', reason: 'not-open' });
  });
});
