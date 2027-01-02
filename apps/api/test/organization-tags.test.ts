import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { CHAT_TAGS_PER_KIND_MAX, chatTagOptionsOf, DEFAULT_CHAT_STATUSES } from '@metro-labs/core/chat-tags';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const BOSS = 'user_01BOSS';
const ANN = 'user_01ANN';
const AGENT = 'agent000001';
const STATUSES = DEFAULT_CHAT_STATUSES.map((name) => ({ name, chats: 0 }));
const UPDATED = { by: 'updated', direction: 'desc' };

let held: TestDb;
let server: Server;
let base = '';
let now = Date.parse('2026-12-31T09:00:00.000Z');
let told: string[] = [];

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

async function api(method: string, path: string, body?: unknown, who = BOSS, org = TEST_OWNER): Promise<Answer> {
  now += 1000;
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: org, role: who === BOSS ? 'admin' : 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const usage = async (): Promise<Record<string, unknown>> => (await api('GET', '/api/chat-tags/usage')).body;
const at = (kind: string, name: string): string => `/api/chat-tags/${kind}/${encodeURIComponent(name)}`;

async function chatWith(tags: unknown, who = BOSS): Promise<string> {
  now += 1000;
  const id = ((await api('POST', '/api/chats', { agent: AGENT, text: 'Hello' }, who)).body.chat as { id: string }).id;
  expect((await api('PUT', `/api/chats/${id}/tags`, tags, who)).status).toBe(200);
  return id;
}

const tagsOf = async (chat: string, who = BOSS): Promise<unknown> => ((await api('GET', `/api/chats/${chat}`, undefined, who)).body.chat as { tags: unknown }).tags;

beforeAll(async () => {
  held = await testDb();
  const seal = randomBytes(32);
  const signer = { kid: 'chat-key', privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey };
  const deps: ChatsApiDeps = {
    keys: await testKeys(), db: () => held.db, seal: () => seal, signer: () => signer, now: () => now,
    live: { chat: () => undefined, person: () => undefined, routines: () => undefined, everyone: (owner) => { told.push(owner); } },
  };
  ({ server, base } = await serve((req, res) => handleChatsApiRequest(req, res, deps)));
}, PGLITE_START_MS);

beforeEach(async () => {
  told = [];
  await held.reset();
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase().slice(4)}, 'now', 'now') ON CONFLICT DO NOTHING`);
  await held.db.execute(sql`INSERT INTO users (id, updated_at) VALUES (${BOSS}, 'now'), (${ANN}, 'now')`);
  for (const who of [BOSS, ANN]) await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${who}, ${who === BOSS ? 'admin' : 'member'}, 1, 1)`);
  await held.db.execute(sql`INSERT INTO agents (id, owner, kind, host, added_at) VALUES (${AGENT}, ${TEST_OWNER}, 'box', 'lisa.agents.metro.box', 'now')`);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('the projects, statuses and labels of an organization', () => {
  test('every member reads each name with its number of chats, private chats of others too', async () => {
    expect(await usage()).toEqual({ projects: [], statuses: STATUSES, labels: [] });
    await chatWith({ project: 'Website', status: 'done', labels: ['bug', 'ui'] });
    await chatWith({ project: 'Website', labels: ['bug'] }, ANN);
    const expected = { projects: [{ name: 'Website', chats: 2, createdBy: BOSS }], statuses: STATUSES.map((row) => (row.name === '✅ Done' ? { ...row, chats: 1 } : row)), labels: [{ name: 'bug', chats: 2 }, { name: 'ui', chats: 1 }] };
    expect(await usage()).toEqual(expected);
    expect((await api('GET', '/api/chat-tags/usage', undefined, ANN)).body).toEqual(expected);
    expect((await api('GET', '/api/chat-tags/usage', undefined, BOSS, TEST_STRANGER)).body).toEqual({ projects: [], statuses: STATUSES, labels: [] });
  });

  test('a project names the person who created it, a member too', async () => {
    await chatWith({ project: 'Hers' }, ANN);
    await chatWith({ project: 'Hers' });
    expect((await usage()).projects).toEqual([{ name: 'Hers', chats: 2, createdBy: ANN }]);
  });

  test('only an admin creates, renames and deletes, and every open page is told', async () => {
    expect((await api('POST', '/api/chat-tags/project', { name: 'Website' }, ANN)).status).toBe(403);
    expect((await api('PATCH', at('status', '✅ Done'), { name: 'Shipped' }, ANN)).status).toBe(403);
    expect((await api('DELETE', at('status', '✅ Done'), undefined, ANN)).status).toBe(403);
    expect(told).toEqual([]);
    expect((await api('POST', '/api/chat-tags/project', { name: '  Web  site ' })).body.projects).toEqual([{ name: 'Web site', chats: 0, createdBy: BOSS }]);
    expect(told).toEqual([TEST_OWNER]);
    expect((await api('PATCH', at('project', 'Web site'), { name: 'A/B test' })).body.projects).toEqual([{ name: 'A/B test', chats: 0, createdBy: BOSS }]);
    expect((await api('DELETE', at('project', 'A/B test'))).body.projects).toEqual([]);
    expect(told).toHaveLength(3);
  });

  test('refuses a bad name, a taken one and one that is gone', async () => {
    for (const name of ['', '  ', 7, null, 'x'.repeat(25)]) expect((await api('POST', '/api/chat-tags/label', { name })).status).toBe(400);
    await api('POST', '/api/chat-tags/label', { name: 'bug' });
    expect(await api('POST', '/api/chat-tags/label', { name: 'BUG' })).toEqual({ status: 409, body: { error: 'A label named “bug” already exists.' } });
    expect(await api('POST', '/api/chat-tags/status', { name: 'done' })).toEqual({ status: 409, body: { error: 'A status named “✅ Done” already exists.' } });
    await api('POST', '/api/chat-tags/label', { name: 'ui' });
    expect((await api('PATCH', at('label', 'ui'), { name: 'Bug' })).status).toBe(409);
    expect((await api('PATCH', at('label', 'ui'), { name: 'UI' })).body.labels).toEqual([{ name: 'bug', chats: 0 }, { name: 'UI', chats: 0 }]);
    expect(await api('DELETE', at('label', 'gone'))).toEqual({ status: 404, body: { error: 'This label does not exist any more.' } });
    expect((await api('PATCH', '/api/chat-tags/label/%E0%A4%A', { name: 'x' })).status).toBe(404);
    for (const method of ['PATCH', 'DELETE']) expect((await api(method, at('label', 'b\0g'), method === 'PATCH' ? { name: 'x' } : undefined)).status).toBe(404);
    expect((await api('PATCH', at('priority', 'High'), { name: 'x' })).status).toBe(404);
    expect((await api('DELETE', at('label', 'bug'), undefined, BOSS, TEST_STRANGER)).status).toBe(404);
    expect((await usage()).labels).toHaveLength(2);
  });

  test('a rename follows every chat, and a delete leaves the chats without it', async () => {
    const mine = await chatWith({ project: 'Website', status: 'Waiting', labels: ['bug', 'ui'] });
    const hers = await chatWith({ project: 'Website', labels: ['bug'] }, ANN);
    await api('PATCH', at('project', 'website'), { name: 'Site' });
    await api('PATCH', at('label', 'bug'), { name: 'defect' });
    await api('DELETE', at('status', 'Waiting'));
    expect(await tagsOf(mine)).toEqual({ project: 'Site', status: null, priority: null, labels: ['defect', 'ui'] });
    await api('DELETE', at('project', 'Site'));
    await api('DELETE', at('label', 'defect'));
    expect(await tagsOf(mine)).toEqual({ project: null, status: null, priority: null, labels: ['ui'] });
    expect(await tagsOf(hers, ANN)).toEqual({ project: null, status: null, priority: null, labels: [] });
  });

  test('a default status renamed or deleted stays so, in its place', async () => {
    const chat = await chatWith({ status: 'done' });
    await api('POST', '/api/chat-tags/status', { name: 'On hold' });
    await api('PATCH', at('status', '🎯 To-do'), { name: 'Backlog' });
    const left = await api('DELETE', at('status', '🔍 In review'));
    expect(left.body.statuses).toEqual([{ name: 'Backlog', chats: 0 }, { name: '🚧 In progress', chats: 0 }, { name: '✅ Done', chats: 1 }, { name: 'On hold', chats: 0 }]);
    expect((await api('GET', '/api/chat-tags')).body.statuses).toEqual(['Backlog', '🚧 In progress', '✅ Done', 'On hold']);
    for (const name of ['Backlog', '🚧 In progress', '✅ Done', 'On hold']) await api('DELETE', at('status', name));
    expect((await usage()).statuses).toEqual([]);
    expect(await tagsOf(chat)).toEqual({ project: null, status: null, priority: null, labels: [] });
  });

  test('the saved filters and section orders of every person follow', async () => {
    await chatWith({ project: 'Website', labels: ['bug', 'ui'] });
    const view = { groupBy: 'project', sort: UPDATED, sections: { project: ['website', null], label: ['ui', 'bug', null] }, filters: [{ field: 'project', value: 'Website' }, { field: 'label', value: 'bug', exclude: true }] };
    expect((await api('PUT', '/api/chats/view', view, ANN)).status).toBe(200);
    await api('PATCH', at('project', 'Website'), { name: 'Site' });
    await api('DELETE', at('label', 'bug'));
    expect((await api('GET', '/api/chats/view', undefined, ANN)).body.view).toMatchObject({ sections: { project: ['site', null], label: ['ui', null] }, filters: [{ field: 'project', value: 'Site' }] });
    await api('DELETE', at('project', 'Site'));
    expect((await api('GET', '/api/chats/view', undefined, ANN)).body.view).not.toHaveProperty('filters');
  });

  test('the filters of the board follow too', async () => {
    await chatWith({ project: 'Website', labels: ['bug'] });
    const board = { on: true, columnBy: 'project', sort: UPDATED, filters: [{ field: 'project', value: 'Website' }, { field: 'label', value: 'bug' }], fields: ['labels'] };
    expect((await api('PUT', '/api/chats/view', { groupBy: null, board }, ANN)).status).toBe(200);
    await api('PATCH', at('project', 'Website'), { name: 'Site' });
    await api('DELETE', at('label', 'bug'));
    expect((await api('GET', '/api/chats/view', undefined, ANN)).body.view).toMatchObject({ board: { ...board, filters: [{ field: 'project', value: 'Site' }] } });
    await api('DELETE', at('project', 'Site'));
    expect(((await api('GET', '/api/chats/view', undefined, ANN)).body.view as { board: object }).board).toEqual({ on: true, columnBy: 'project', sort: UPDATED, fields: ['labels'] });
  });

  test('an organization full of statuses keeps a list a page can read when its defaults become rows', async () => {
    await held.db.execute(sql`INSERT INTO chat_tags (id, owner, kind, name, created_at) SELECT 'state' || lpad(n::text, 6, '0'), ${TEST_OWNER}, 'status', 'state ' || n, n + 10 FROM generate_series(1, ${CHAT_TAGS_PER_KIND_MAX}) n`);
    await api('PATCH', at('status', 'state 1'), { name: 'first' });
    const names = (await api('GET', '/api/chat-tags')).body.statuses as string[];
    expect([names.length, names[0], names[4]]).toEqual([CHAT_TAGS_PER_KIND_MAX, '🎯 To-do', 'first']);
    expect(chatTagOptionsOf({ projects: [], statuses: names, labels: [] }).statuses).toHaveLength(CHAT_TAGS_PER_KIND_MAX);
  });

  test('a name of one or two dots is renamed and deleted like any other', async () => {
    for (const name of ['.', '..']) {
      await api('POST', '/api/chat-tags/label', { name });
      expect((await api('PATCH', at('label', `${name} `), { name: `${name}a` })).body.labels).toEqual([{ name: `${name}a`, chats: 0 }]);
      await api('PATCH', at('label', `${name}a`), { name });
      expect((await api('DELETE', at('label', `${name} `))).body.labels).toEqual([]);
    }
  });

  test('stops at the limit of a kind', async () => {
    await held.db.execute(sql`INSERT INTO chat_tags (id, owner, kind, name, created_at) SELECT 'label' || lpad(n::text, 6, '0'), ${TEST_OWNER}, 'label', 'label ' || n, n FROM generate_series(1, ${CHAT_TAGS_PER_KIND_MAX}) n`);
    expect((await api('POST', '/api/chat-tags/label', { name: 'one more' })).status).toBe(409);
  });
});
