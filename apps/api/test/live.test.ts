import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { approvalStore } from '@metro-labs/connectors/db/mcp-approvals';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { connectors } from '../src/db/schema.ts';
import { watchApprovals } from '../src/live/approvals.ts';
import { handleLiveRequest } from '../src/live/api.ts';
import { LiveHub } from '../src/live/hub.ts';
import { chatReaders } from '../src/live/readers.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { enrolled } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { LiveReader, quiet, until, type Who } from './live-reader.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const DAVE = 'user_01DAVE';
const AGENT = 'agent000001';
const CONN = 'conn0000001';

let held: TestDb;
let server: Server;
let hub: LiveHub;
let stopWatch: () => void = () => undefined;
let base = '';
const seal = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };
const readers: LiveReader[] = [];
const seats = new Map<string, string>();

const alice: Who = { sub: ALICE, role: 'admin' };
const bob: Who = { sub: BOB };
const carol: Who = { sub: CAROL };
const dave: Who = { sub: DAVE, org: TEST_STRANGER, role: 'admin' };

const authOf = (who: Who): Promise<string> => bearer({ sub: who.sub, sid: who.sid ?? `sid_${who.sub}`, org_id: who.org === undefined ? TEST_OWNER : who.org, role: who.role ?? 'member', ...(who.exp === undefined ? {} : { exp: who.exp }), ...(who.use === undefined ? {} : { use: who.use }) });

async function call(method: string, path: string, who: Who, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}${path}`, { method, headers: { authorization: await authOf(who), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
}

async function listen(who: Who): Promise<LiveReader> {
  const control = new AbortController();
  const res = await fetch(`${base}/api/live`, { headers: { authorization: await authOf(who), accept: 'text/event-stream' }, signal: control.signal });
  const reader = new LiveReader(res, control);
  readers.push(reader);
  return reader;
}

const statusOf = async (who: Who | null, method = 'GET'): Promise<number> => (await fetch(`${base}/api/live`, { method, headers: who === null ? {} : { authorization: await authOf(who) } })).status;

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  hub = new LiveHub({ readers: chatReaders(() => held.db), perPerson: 3, total: 6, beatMs: 40, gatherMs: 10 });
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => Date.now(), live: hub };
  ({ server, base } = await serve((req, res) => handleLiveRequest(req, res, { keys, hub }) || handleChatsApiRequest(req, res, chats)));
}, PGLITE_START_MS);

beforeEach(async () => {
  for (const reader of readers.splice(0)) reader.close();
  await until(() => hub.count === 0);
  stopWatch();
  await held.reset();
  await held.client.exec('TRUNCATE chat_tags, chats CASCADE');
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (${org}, ${`Org ${org.slice(-4)}`}, ${org.toLowerCase()}, 'now', 'now')`);
  for (const [user, name, org, role] of [[ALICE, 'Alice', TEST_OWNER, 'admin'], [BOB, 'Bob', TEST_OWNER, 'member'], [CAROL, 'Carol', TEST_OWNER, 'member'], [DAVE, 'Dave', TEST_STRANGER, 'admin']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${String(name).toLowerCase()}@example.com`}, 'now')`);
    seats.set(String(user), accountId('om'));
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${seats.get(String(user))}, ${org}, ${user}, ${role}, 0, 0)`);
  }
  await enrolled(held.db, AGENT, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  for (const reader of readers.splice(0)) reader.close();
  stopWatch();
  server.close();
  await held.close();
});

describe('the live stream of a signed-in page', () => {
  test('only a signed-in person of an organization gets one, by GET with the bearer in the header', async () => {
    expect(await statusOf(null)).toBe(401);
    expect(await statusOf({ sub: BOB, org: null })).toBe(401);
    expect(await statusOf({ sub: BOB, use: 'run' })).toBe(401);
    expect(await statusOf(bob, 'POST')).toBe(405);
    expect(await statusOf(bob, 'OPTIONS')).toBe(204);
    expect(hub.count).toBe(0);
    const open = await listen(bob);
    expect(open.res.status).toBe(200);
    expect(open.res.headers.get('content-type')).toBe('text/event-stream');
    await until(() => open.comments.includes('open') && open.comments.includes('beat'));
    expect(hub.count).toBe(1);
  });

  test('a chat change reaches only the people who can read that chat, in that organization, and names nothing but the chat', async () => {
    const [a, b, c, d] = await Promise.all([alice, bob, carol, dave].map(listen));
    await until(() => hub.count === 4);
    const chat = String((((await call('POST', '/api/chats', alice, { agent: AGENT, text: 'The secret plan' })).chat) as { id: string }).id);
    await until(() => a.notices.length === 1);
    expect(a.notices).toEqual([{ t: 'chat', chat }]);
    expect(a.raw.join('')).not.toContain('secret');
    await call('PATCH', `/api/chats/${chat}`, alice, { members: [BOB] });
    await until(() => b.notices.length === 1);
    await call('POST', `/api/chats/${chat}/messages`, bob, { text: 'Count me in' });
    await until(() => b.notices.length === 2 && a.notices.length === 3);
    await call('PATCH', `/api/chats/${chat}`, alice, { members: [] });
    await until(() => b.notices.length === 3);
    await call('POST', `/api/chats/${chat}/messages`, alice, { text: 'Without Bob now' });
    await until(() => a.notices.length === 5);
    await quiet();
    expect(b.notices).toHaveLength(3);
    expect(c.notices).toEqual([]);
    await call('PATCH', `/api/chats/${chat}`, alice, { shared: 'organization' });
    await until(() => c.notices.length === 1 && b.notices.length === 4);
    await call('DELETE', `/api/chats/${chat}`, alice);
    await until(() => c.notices.length === 2 && b.notices.length === 5 && a.notices.length === 7);
    await quiet();
    expect(c.notices).toEqual([{ t: 'chat', chat }, { t: 'chat', chat }]);
    expect(d.notices).toEqual([]);
  });

  test('a pin, an unread mark, a new list view, a favorite model or their order reaches only that person’s own pages', async () => {
    const chat = String((((await call('POST', '/api/chats', bob, { agent: AGENT, text: 'Mine' })).chat) as { id: string }).id);
    const [b1, b2, a] = await Promise.all([bob, bob, alice].map(listen));
    await until(() => hub.count === 3);
    await call('PUT', `/api/chats/${chat}/pin`, bob);
    await call('PUT', `/api/chats/${chat}/unread`, bob);
    await call('PUT', '/api/chats/view', bob, { groupBy: 'status' });
    await call('PUT', '/api/chats/view/favorites', bob, { connection: 'connCodex01', model: 'gpt-6.3', favorite: true });
    await call('PUT', '/api/chats/view/favorites', bob, { order: [{ connection: 'connCodex01', model: 'gpt-6.3' }] });
    await until(() => b1.notices.length === 5 && b2.notices.length === 5);
    await quiet();
    expect(b1.notices).toEqual([{ t: 'chats' }, { t: 'chats' }, { t: 'chats' }, { t: 'chats' }, { t: 'chats' }]);
    expect(a.notices).toEqual([]);
  });

  test('a changed project, status or label name reaches every page of that organization and no other', async () => {
    const [a, b, d] = await Promise.all([alice, bob, dave].map(listen));
    await until(() => hub.count === 3);
    await call('POST', '/api/chat-tags/label', alice, { name: 'bug' });
    await until(() => a.notices.length === 1 && b.notices.length === 1);
    await quiet();
    expect([a.notices, b.notices, d.notices]).toEqual([[{ t: 'chats', tags: true }], [{ t: 'chats', tags: true }], []]);
  });
});

describe('the limits of the live stream', () => {
  test('a person gets at most three, Metro at most six, and a closed stream frees its place', async () => {
    const held3 = await Promise.all([bob, bob, bob].map(listen));
    await until(() => hub.count === 3);
    const full = await fetch(`${base}/api/live`, { headers: { authorization: await authOf(bob) } });
    expect(full.status).toBe(429);
    expect(full.headers.get('content-type')).toContain('application/json');
    held3[0]?.close();
    await until(() => hub.count === 2);
    await listen(bob);
    await Promise.all([alice, alice, carol].map(listen));
    await until(() => hub.count === 6);
    expect(await statusOf(dave)).toBe(429);
  });

  test('a stream ends when its token expires and when its session signs out, and the next one opens with a fresh token', async () => {
    const short = await listen({ ...bob, exp: Math.floor(Date.now() / 1000) + 2 });
    const signedOut = await listen({ ...alice, sid: 'sid_leaving' });
    const other = await listen(alice);
    await until(() => hub.count === 3);
    hub.endSession('sid_leaving');
    await until(() => signedOut.ended);
    expect(other.ended).toBe(false);
    await until(() => short.ended, 4_000);
    expect(hub.count).toBe(1);
    expect((await listen(bob)).res.status).toBe(200);
  });

  test('a copy of the api that stops ends every live stream, so each page opens its next one on the other copy', async () => {
    const streams = await Promise.all([alice, bob, carol].map(listen));
    await until(() => hub.count === 3);
    hub.endAll();
    await until(() => streams.every((stream) => stream.ended));
    expect(hub.count).toBe(0);
  });
});

describe('approvals asked through mcp.metro.box', () => {
  test('reach, within a second, only the people who may answer them', async () => {
    stopWatch = watchApprovals({ db: () => held.db, hub, now: () => Date.now(), everyMs: 50 });
    await held.db.insert(connectors).values({ id: CONN, owner: TEST_OWNER, name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'none', createdBy: ALICE, createdAt: 'now', updatedAt: 'now' });
    const [a, b, c, d] = await Promise.all([alice, bob, carol, dave].map(listen));
    await until(() => hub.count === 4);
    const store = approvalStore(() => held.db);
    const ask = (tool: string, who: { agent: string; owner: string } | { user: string; owner: string } = { agent: AGENT, owner: TEST_OWNER }) => store.request(who, { connector: CONN, tool, digest: tool.padEnd(43, 'x'), preview: '{}' }, Date.now());
    const first = await ask('create_page');
    await until(() => a.notices.length === 1);
    expect(a.notices).toEqual([{ t: 'approvals', agent: AGENT }]);
    await held.db.execute(sql`INSERT INTO item_grants (id, owner, connector, member, policy, created_by, created_at) VALUES (${accountId('grant')}, ${TEST_OWNER}, ${CONN}, ${seats.get(BOB)}, '{}', ${ALICE}, 0)`);
    await ask('update_page');
    await until(() => b.notices.length === 1 && a.notices.length === 2);
    await store.answer({ agent: AGENT, owner: TEST_OWNER }, first.id, 'allow', Date.now());
    await until(() => a.notices.length === 3 && b.notices.length === 2);
    await ask('search', { user: CAROL, owner: TEST_OWNER });
    await until(() => c.notices.length === 1 && a.notices.length === 4);
    await quiet(200);
    expect(c.notices).toEqual([{ t: 'access' }]);
    expect(b.notices).toEqual([{ t: 'approvals', agent: AGENT }, { t: 'approvals', agent: AGENT }]);
    expect(d.notices).toEqual([]);
  });
});
