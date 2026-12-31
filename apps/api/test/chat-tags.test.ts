import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { FAVORITE_MODELS_MAX } from '@metro-labs/core/chat';
import { CHAT_LABELS_MAX, CHAT_TAGS_PER_KIND_MAX, DEFAULT_CHAT_STATUSES, SECTION_ORDER_MAX } from '@metro-labs/core/chat-tags';
import { handleAgentChatsRequest, TAG_CHANGES_PER_HOUR, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const DAVE = 'user_01DAVE';
const AGENT = 'agent000001';
const OTHER_AGENT = 'agent000002';
const UPDATED = { by: 'updated', direction: 'desc' };
const NONE = { project: [], label: [], status: [], priority: [] };

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = Date.parse('2026-12-17T09:00:00.000Z');
let ours: SignedAgent;
let theirs: SignedAgent;
const seal = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

async function api(method: string, path: string, body?: unknown, who = ALICE, org = TEST_OWNER): Promise<Answer> {
  const res = await request(`${base}${path}`, method, await bearer({ sub: who, org_id: org, role: 'member' }), body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function start(who = ALICE): Promise<string> {
  const res = await api('POST', '/api/chats', { agent: AGENT, text: 'Hello' }, who);
  expect(res.status).toBe(200);
  return (res.body.chat as { id: string }).id;
}

function tag(chat: string, change: unknown, who = ALICE, org = TEST_OWNER): Promise<Answer> {
  now += 1000;
  return api('PUT', `/api/chats/${chat}/tags`, change, who, org);
}

const tagsOf = async (chat: string, who = ALICE): Promise<unknown> => ((await api('GET', `/api/chats/${chat}`, undefined, who)).body.chat as { tags: unknown }).tags;

const lines = async (chat: string): Promise<{ author: string | null; event?: unknown }[]> =>
  ((await api('GET', `/api/chats/${chat}?events=1`)).body.messages as { role: string; author: string | null; event?: unknown }[]).filter((m) => m.role === 'event');

async function asAgent(agent: SignedAgent, body: unknown): Promise<Answer> {
  now += 1000;
  const res = await agentCall({ base, host } as never, agent, '/api/agents/chats/tags', body, now);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  now = Date.parse('2026-12-17T09:00:00.000Z');
  await held.reset();
  await held.client.exec('TRUNCATE chat_tags, chats CASCADE');
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
  for (const [user, name, org] of [[ALICE, 'Alice', TEST_OWNER], [BOB, 'Bob', TEST_OWNER], [DAVE, 'Dave', TEST_STRANGER]]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${`${String(name).toLowerCase()}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${org}, ${user}, 'member', 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  theirs = await enrolled(held.db, OTHER_AGENT, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('the project, the status and the labels of a chat', () => {
  test('a new chat has none, and a save keeps what it names and leaves the rest', async () => {
    const chat = await start();
    expect(await tagsOf(chat)).toEqual({ project: null, status: null, priority: null, labels: [] });
    expect((await tag(chat, { project: 'Website', labels: ['bug', 'urgent'] })).body).toMatchObject({ tags: { project: 'Website', status: null, labels: ['bug', 'urgent'] }, changed: true });
    expect((await tag(chat, { status: '  On   hold ' })).body.tags).toEqual({ project: 'Website', status: 'On hold', priority: null, labels: ['bug', 'urgent'] });
    expect((await tag(chat, { project: null, labels: ['urgent', 'design'] })).body.tags).toEqual({ project: null, status: 'On hold', priority: null, labels: ['urgent', 'design'] });
    expect(await tagsOf(chat)).toEqual({ project: null, status: 'On hold', priority: null, labels: ['urgent', 'design'] });
    const listed = (await api('GET', '/api/chats')).body.chats as { id: string; tags: unknown }[];
    expect(listed.find((one) => one.id === chat)?.tags).toEqual({ project: null, status: 'On hold', priority: null, labels: ['urgent', 'design'] });
  });

  test('a chat can start in a project: a known name keeps its spelling, a new one joins the list, and no line is left', async () => {
    const first = await api('POST', '/api/chats', { agent: AGENT, text: 'Hello', project: ' Website ' });
    expect(first.status).toBe(200);
    expect((first.body.chat as { tags: unknown }).tags).toEqual({ project: 'Website', status: null, priority: null, labels: [] });
    const chat = (first.body.chat as { id: string }).id;
    expect(await tagsOf(chat)).toEqual({ project: 'Website', status: null, priority: null, labels: [] });
    expect(await lines(chat)).toEqual([]);
    const second = await api('POST', '/api/chats', { agent: AGENT, text: 'Hello', project: 'WEBSITE' }, BOB);
    expect((second.body.chat as { tags: unknown }).tags).toEqual({ project: 'Website', status: null, priority: null, labels: [] });
    expect((await api('GET', '/api/chat-tags')).body).toMatchObject({ projects: ['Website'] });
    const none = await api('POST', '/api/chats', { agent: AGENT, text: 'Hello', project: null });
    expect((none.body.chat as { tags: unknown }).tags).toEqual({ project: null, status: null, priority: null, labels: [] });
    for (const project of [7, ['Website'], { name: 'Website' }]) expect((await api('POST', '/api/chats', { agent: AGENT, text: 'Hello', project })).status).toBe(400);
    expect(((await api('GET', '/api/chats')).body.chats as unknown[]).length).toBe(2);
  });

  test('the names belong to the organization: everyone gets the same lists, another organization gets none', async () => {
    const chat = await start();
    await tag(chat, { project: 'Website', status: 'Todo', labels: ['bug'] });
    const other = await start(BOB);
    expect((await tag(other, { project: 'WEBSITE', status: 'Closed', labels: ['Bug', 'idea'] }, BOB)).body).toMatchObject({
      tags: { project: 'Website', status: 'Closed', labels: ['bug', 'idea'] },
      options: { projects: ['Website'], statuses: [...DEFAULT_CHAT_STATUSES, 'Todo', 'Closed'], labels: ['bug', 'idea'] },
    });
    expect((await api('GET', '/api/chat-tags', undefined, BOB)).body).toEqual({ projects: ['Website'], statuses: [...DEFAULT_CHAT_STATUSES, 'Todo', 'Closed'], labels: ['bug', 'idea'] });
    expect((await api('GET', '/api/chat-tags', undefined, DAVE, TEST_STRANGER)).body).toEqual({ projects: [], statuses: [...DEFAULT_CHAT_STATUSES], labels: [] });
    await tag(chat, { project: null, status: null, labels: [] });
    expect((await api('GET', '/api/chat-tags')).body).toEqual({ projects: ['Website'], statuses: [...DEFAULT_CHAT_STATUSES, 'Todo', 'Closed'], labels: ['bug', 'idea'] });
  });

  test('every organization starts with the default statuses, and a name typed without its emoji finds the one that has it', async () => {
    const chat = await start();
    expect(DEFAULT_CHAT_STATUSES).toEqual(['🎯 To-do', '🚧 In progress', '🔍 In review', '✅ Done']);
    expect((await tag(chat, { status: 'done', labels: ['Bug'] })).body).toMatchObject({ tags: { status: '✅ Done', labels: ['Bug'] }, options: { statuses: [...DEFAULT_CHAT_STATUSES] } });
    expect((await tag(chat, { status: '🚧 in progress', labels: ['🐛 Bug'] })).body.tags).toEqual({ project: null, status: '🚧 In progress', priority: null, labels: ['🐛 Bug'] });
    const last = (await tag(chat, { labels: ['bug', 'Bug'] })).body as { tags: { labels: string[] }; options: { statuses: string[]; labels: string[] } };
    expect(last.tags.labels).toEqual(['Bug']);
    expect(last.options.statuses).toEqual([...DEFAULT_CHAT_STATUSES]);
    expect([...last.options.labels].sort()).toEqual(['Bug', '🐛 Bug']);
  });

  test('anyone who can open the chat changes them, nobody else', async () => {
    const chat = await start();
    expect((await tag(chat, { status: 'Done' }, BOB)).status).toBe(404);
    await api('PATCH', `/api/chats/${chat}`, { members: [BOB] });
    expect((await tag(chat, { status: 'Done' }, BOB)).status).toBe(200);
    expect((await tag(chat, { status: 'Done' }, DAVE, TEST_STRANGER)).status).toBe(404);
    expect(await tagsOf(chat, BOB)).toMatchObject({ status: '✅ Done' });
  });

  test('a change leaves one line saying what moved, and a save that changes nothing leaves none', async () => {
    const chat = await start();
    await tag(chat, { project: 'Website', status: 'Todo', labels: ['bug'] });
    await tag(chat, { project: 'website', status: 'Todo', labels: ['BUG'] });
    await tag(chat, { status: 'Done', labels: ['idea'] });
    await tag(chat, { project: null });
    expect(await lines(chat)).toEqual([
      expect.objectContaining({ author: ALICE, event: { kind: 'tags', project: { from: null, to: 'Website' }, status: { from: null, to: 'Todo' }, labels: { added: ['bug'], removed: [] } } }),
      expect.objectContaining({ author: ALICE, event: { kind: 'tags', status: { from: 'Todo', to: '✅ Done' }, labels: { added: ['idea'], removed: ['bug'] } } }),
      expect.objectContaining({ author: ALICE, event: { kind: 'tags', project: { from: 'Website', to: null } } }),
    ]);
  });

  test('the priority is one of four fixed words, whatever the case, and a change leaves a line', async () => {
    const chat = await start();
    expect((await tag(chat, { priority: 'High' })).body).toMatchObject({ tags: { project: null, status: null, priority: 'High', labels: [] }, changed: true });
    expect((await tag(chat, { priority: ' urgent ' })).body.tags).toMatchObject({ priority: 'Urgent' });
    expect((await tag(chat, { priority: 'URGENT' })).body).toMatchObject({ tags: { priority: 'Urgent' }, changed: false });
    expect((await tag(chat, { status: 'Done' })).body.tags).toMatchObject({ status: '✅ Done', priority: 'Urgent' });
    const listed = (await api('GET', '/api/chats')).body.chats as { id: string; tags: unknown }[];
    expect(listed.find((one) => one.id === chat)?.tags).toEqual({ project: null, status: '✅ Done', priority: 'Urgent', labels: [] });
    expect((await tag(chat, { priority: null })).body.tags).toMatchObject({ status: '✅ Done', priority: null });
    for (const bad of [{ priority: 'Critical' }, { priority: '' }, { priority: 1 }, { priority: ['High'] }]) expect((await tag(chat, bad)).status).toBe(400);
    expect(await tagsOf(chat)).toEqual({ project: null, status: '✅ Done', priority: null, labels: [] });
    expect((await lines(chat)).map((line) => line.event)).toEqual([
      { kind: 'tags', priority: { from: null, to: 'High' } },
      { kind: 'tags', priority: { from: 'High', to: 'Urgent' } },
      { kind: 'tags', status: { from: null, to: '✅ Done' } },
      { kind: 'tags', priority: { from: 'Urgent', to: null } },
    ]);
    expect((await api('GET', '/api/chat-tags')).body).toEqual({ projects: [], statuses: [...DEFAULT_CHAT_STATUSES], labels: [] });
    await expect(held.client.exec(`UPDATE chats SET priority = 'Critical' WHERE id = '${chat}'`)).rejects.toThrow();
  });

  test('a chat with only a priority is read with it, and the agent of the chat can set it', async () => {
    const chat = await start();
    await tag(chat, { priority: 'Low' });
    expect(await tagsOf(chat)).toEqual({ project: null, status: null, priority: 'Low', labels: [] });
    expect((await asAgent(ours, { chat, priority: 'medium' })).body).toMatchObject({ tags: { priority: 'Medium' }, changed: true });
    expect((await asAgent(ours, { chat, priority: 'Soon' })).status).toBe(400);
    expect(await tagsOf(chat)).toMatchObject({ priority: 'Medium' });
  });

  test('refuses what is not a name, too many labels, and a name past the limit of the organization', async () => {
    const chat = await start();
    for (const bad of [{ project: 7 }, { status: ['Done'] }, { labels: 'bug' }, { labels: ['ok', ''] }, { labels: Array.from({ length: CHAT_LABELS_MAX + 1 }, (_, at) => `label ${String(at)}`) }, 'Done']) {
      expect((await tag(chat, bad)).status).toBe(400);
    }
    expect((await tag(chat, { status: 'x'.repeat(40) })).body.tags).toMatchObject({ status: 'x'.repeat(24) });
    await held.db.execute(sql`INSERT INTO chat_tags (id, owner, kind, name, created_at) SELECT 'tag' || lpad(n::text, 8, '0'), ${TEST_OWNER}, 'project', 'Project ' || n::text, 0 FROM generate_series(1, ${CHAT_TAGS_PER_KIND_MAX}) AS n`);
    expect((await tag(chat, { project: 'One more' })).status).toBe(409);
    expect((await tag(chat, { project: 'project 7' })).body.tags).toMatchObject({ project: 'Project 7' });
  });

  test('deleting the chat keeps the names, and the tags never leave with another chat', async () => {
    const chat = await start();
    const other = await start();
    await tag(chat, { project: 'Website', labels: ['bug'] });
    await tag(other, { project: 'Website', labels: ['bug'] });
    expect((await api('DELETE', `/api/chats/${chat}`)).status).toBe(200);
    expect(await tagsOf(other)).toEqual({ project: 'Website', status: null, priority: null, labels: ['bug'] });
    expect((await api('GET', '/api/chat-tags')).body).toMatchObject({ projects: ['Website'], labels: ['bug'] });
  });
});

describe('how a person groups their chat list', () => {
  test('it is kept per person and per organization, and only the four fields or nothing are accepted', async () => {
    const view = (groupBy: string | null, sort = UPDATED): unknown => ({ view: { groupBy, sort, agents: [], sections: NONE } });
    expect((await api('GET', '/api/chats/view')).body).toEqual(view(null));
    expect((await api('PUT', '/api/chats/view', { groupBy: 'status' })).body).toEqual(view('status'));
    expect((await api('GET', '/api/chats/view')).body).toEqual(view('status'));
    expect((await api('GET', '/api/chats/view', undefined, BOB)).body).toEqual(view(null));
    expect((await api('GET', '/api/chats/view', undefined, DAVE, TEST_STRANGER)).body).toEqual(view(null));
    expect((await api('PUT', '/api/chats/view', { groupBy: 'label' })).body).toEqual(view('label'));
    expect((await api('PUT', '/api/chats/view', { groupBy: 'priority' })).body).toEqual(view('priority'));
    expect((await api('GET', '/api/chats/view')).body).toEqual(view('priority'));
    expect((await api('PUT', '/api/chats/view', { groupBy: null })).body).toEqual(view(null));
    for (const bad of [{ groupBy: 'agent' }, { groupBy: 7 }, {}, 'status', null]) expect((await api('PUT', '/api/chats/view', bad)).status).toBe(400);
    expect((await api('GET', '/api/chats/view')).body).toEqual(view(null));
  });

  test('the sort is kept with the view, and a save without it leaves it as it was', async () => {
    const urgent = { by: 'priority', direction: 'asc' };
    expect((await api('PUT', '/api/chats/view', { groupBy: 'status', sort: urgent })).body).toEqual({ view: { groupBy: 'status', sort: urgent, agents: [], sections: NONE } });
    expect((await api('PUT', '/api/chats/view', { groupBy: 'label' })).body).toEqual({ view: { groupBy: 'label', sort: urgent, agents: [], sections: NONE } });
    expect((await api('GET', '/api/chats/view')).body).toEqual({ view: { groupBy: 'label', sort: urgent, agents: [], sections: NONE } });
    expect((await api('GET', '/api/chats/view', undefined, BOB)).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: NONE } });
    for (const sort of [{ by: 'agent', direction: 'asc' }, { by: 'status' }, { by: 'status', direction: 'up' }, 'status', null, 7])
      expect((await api('PUT', '/api/chats/view', { groupBy: null, sort })).status).toBe(400);
    expect((await api('GET', '/api/chats/view')).body).toEqual({ view: { groupBy: 'label', sort: urgent, agents: [], sections: NONE } });
    expect((await api('PUT', '/api/chats/view', { groupBy: null, sort: UPDATED })).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: NONE } });
  });

  test('the order of the agents is kept with the view, per person, and a save without it leaves it as it was', async () => {
    const order = ['agentBBBBBB', 'agentAAAAAA'];
    expect((await api('PUT', '/api/chats/view', { groupBy: null, agents: order })).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: order, sections: NONE } });
    expect((await api('PUT', '/api/chats/view', { groupBy: 'status' })).body).toEqual({ view: { groupBy: 'status', sort: UPDATED, agents: order, sections: NONE } });
    expect((await api('GET', '/api/chats/view', undefined, BOB)).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: NONE } });
    const many = Array.from({ length: 201 }, (_, at) => `agent${String(at)}`);
    for (const agents of [['a', 'a'], ['not an id'], [7], 'agentAAAAAA', null, many]) expect((await api('PUT', '/api/chats/view', { groupBy: null, agents })).status).toBe(400);
    expect((await api('GET', '/api/chats/view')).body).toEqual({ view: { groupBy: 'status', sort: UPDATED, agents: order, sections: NONE } });
    expect((await api('PUT', '/api/chats/view', { groupBy: null, agents: [] })).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: NONE } });
  });

  test('the order of the sections is kept per person and per grouping, and a save without it, or without a grouping, leaves it as it was', async () => {
    const projects = { ...NONE, project: ['wesh', null, 'snapshot'] };
    expect((await api('PUT', '/api/chats/view', { groupBy: 'project', sections: { project: ['wesh', null, 'snapshot'] } })).body).toEqual({ view: { groupBy: 'project', sort: UPDATED, agents: [], sections: projects } });
    expect((await api('PUT', '/api/chats/view', { groupBy: 'label', sort: UPDATED, agents: [] })).body).toEqual({ view: { groupBy: 'label', sort: UPDATED, agents: [], sections: projects } });
    const both = { ...projects, label: [null, 'bug'] };
    expect((await api('PUT', '/api/chats/view', { groupBy: 'label', sections: { label: [null, 'bug'], other: ['x'] } })).body).toMatchObject({ view: { sections: both } });
    expect((await api('GET', '/api/chats/view')).body).toMatchObject({ view: { groupBy: 'label', sections: both } });
    expect((await api('GET', '/api/chats/view', undefined, BOB)).body).toMatchObject({ view: { sections: NONE } });
    expect((await api('GET', '/api/chats/view', undefined, DAVE, TEST_STRANGER)).body).toMatchObject({ view: { sections: NONE } });
    const many = Array.from({ length: SECTION_ORDER_MAX + 1 }, (_, at) => `project ${String(at)}`);
    for (const project of [['wesh', 'wesh'], [null, null], [''], ['x'.repeat(97)], ['a\u0007b'], [7], 'wesh', null, many])
      expect((await api('PUT', '/api/chats/view', { groupBy: 'project', sections: { project } })).status).toBe(400);
    for (const sections of [null, 'wesh', ['wesh']]) expect((await api('PUT', '/api/chats/view', { groupBy: 'project', sections })).status).toBe(400);
    expect((await api('GET', '/api/chats/view')).body).toMatchObject({ view: { groupBy: 'label', sections: both } });
    const full = Array.from({ length: SECTION_ORDER_MAX }, (_, at) => (at === 0 ? null : `project ${String(at)}`));
    expect((await api('PUT', '/api/chats/view', { groupBy: 'project', sections: { project: full } })).body).toMatchObject({ view: { sections: { ...both, project: full } } });
    expect((await api('PUT', '/api/chats/view', { groupBy: 'project', sections: { project: [] } })).body).toMatchObject({ view: { sections: { ...NONE, label: [null, 'bug'] } } });
  });

  test('filters survive section saves by an older page, stay private, and clear without losing the order', async () => {
    const path = '/api/chats/view';
    const filters = [{ field: 'priority', value: 'High' }, { field: 'member', value: `user:${BOB}`, exclude: true }];
    const sections = { project: ['news', null] };
    await Promise.all([api('PUT', path, { groupBy: 'project', filters }), api('PUT', path, { groupBy: 'project', sections })]);
    expect((await api('GET', path)).body).toMatchObject({ view: { sections, filters } });
    expect((await api('GET', path, undefined, BOB)).body.view).not.toHaveProperty('filters');
    for (const bad of [null, 'x', [...filters, ...filters], [{ field: 'priority', value: 'unknown' }]]) {
      expect((await api('PUT', path, { groupBy: 'status', filters: bad })).status).toBe(400);
    }
    expect((await api('GET', path)).body).toMatchObject({ view: { groupBy: 'project', filters } });
    expect((await api('PUT', path, { groupBy: null, filters: [] })).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: { ...NONE, ...sections } } });
  });

  test('fields survive section and filter saves, stay private, validate, and clear cleanly', async () => {
    const path = '/api/chats/view';
    const fields = ['members', 'labels', 'avatar', 'lastMessage'];
    const sections = { project: ['news', null] };
    await Promise.all([api('PUT', path, { groupBy: 'project', fields }), api('PUT', path, { groupBy: 'project', sections })]);
    expect((await api('GET', path)).body).toMatchObject({ view: { sections, fields } });
    expect((await api('GET', path, undefined, BOB)).body.view).not.toHaveProperty('fields');
    for (const bad of [null, 'labels', ['labels', 'labels'], ['unknown'], [7]]) {
      expect((await api('PUT', path, { groupBy: 'status', fields: bad })).status).toBe(400);
    }
    expect((await api('GET', path)).body).toMatchObject({ view: { groupBy: 'project', fields } });
    expect((await api('PUT', path, { groupBy: null, fields: [] })).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: { ...NONE, ...sections } } });
  });

  test('the board survives list saves and older pages, stays private, validates, and keeps its own filters and fields', async () => {
    const path = '/api/chats/view';
    const board = { on: true, columnBy: 'status', sort: { by: 'created', direction: 'asc' }, filters: [{ field: 'priority', value: 'High' }], fields: ['labels'] };
    const sections = { project: ['news', null] };
    await Promise.all([api('PUT', path, { groupBy: 'project', board }), api('PUT', path, { groupBy: 'project', sections })]);
    expect((await api('GET', path)).body).toMatchObject({ view: { sections, board } });
    expect((await api('GET', path)).body.view).not.toHaveProperty('filters');
    expect((await api('GET', path, undefined, BOB)).body.view).not.toHaveProperty('board');
    for (const bad of [null, 'on', { ...board, on: 1 }, { ...board, columnBy: 'agent' }, { ...board, sort: null }, { ...board, filters: 'x' }, { ...board, fields: ['x'] }, { ...board, columnBy: '__proto__' }, { ...board, filters: [{ field: 'label', value: 'a\u2028<b>' }] }, { ...board, filters: Array.from({ length: 201 }, (_, at) => ({ field: 'label', value: String(at) })) }]) {
      expect((await api('PUT', path, { groupBy: 'status', board: bad })).status).toBe(400);
    }
    const off = { on: false, columnBy: 'label', sort: UPDATED };
    expect((await api('PUT', path, { groupBy: null, board: { ...off, filters: [], fields: [] } })).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: { ...NONE, ...sections }, board: off } });
  });

  test('GET /api/chats includes lastMessage only when preview=1 is requested and skips event messages', async () => {
    const chat = await start();
    await tag(chat, { status: 'In progress' });
    const plain = (await api('GET', '/api/chats')).body.chats as Record<string, unknown>[];
    expect(plain[0]).not.toHaveProperty('lastMessage');
    const withPreview = (await api('GET', '/api/chats?preview=1')).body.chats as { id: string; lastMessage: unknown }[];
    expect(withPreview.find((one) => one.id === chat)?.lastMessage).toEqual({ role: 'user', author: ALICE, text: 'Hello' });
  });

  test('two saves of different groupings at the same time both keep their order', async () => {
    await Promise.all([
      api('PUT', '/api/chats/view', { groupBy: 'project', sections: { project: ['wesh', null] } }),
      api('PUT', '/api/chats/view', { groupBy: 'status', sections: { status: ['done', null] } }),
    ]);
    expect((await api('GET', '/api/chats/view')).body).toMatchObject({ view: { sections: { ...NONE, project: ['wesh', null], status: ['done', null] } } });
  });

  test('a stored order that cannot be read is no order, and the next save starts from it', async () => {
    await api('PUT', '/api/chats/view', { groupBy: 'status', sections: { status: ['done'] } });
    await held.db.execute(sql`UPDATE chat_views SET section_order = ${'{"status": ["done", "done"], "label": "bug", "priority": ["urgent"]}'} WHERE user_id = ${ALICE}`);
    expect((await api('GET', '/api/chats/view')).body).toMatchObject({ view: { sections: { ...NONE, priority: ['urgent'] } } });
    await held.db.execute(sql`UPDATE chat_views SET section_order = ${'not json'} WHERE user_id = ${ALICE}`);
    expect((await api('GET', '/api/chats/view')).body).toMatchObject({ view: { sections: NONE } });
    expect((await api('PUT', '/api/chats/view', { groupBy: 'status', sections: { status: ['to-do'] } })).body).toMatchObject({ view: { sections: { ...NONE, status: ['to-do'] } } });
  });
});

describe('the models a person keeps as favorites', () => {
  const CODEX = { connection: 'connCodex01', model: 'gpt-6.3' };
  const ROUTER = { connection: 'connRouter1', model: 'anthropic/claude-opus-5' };
  const star = (model: object, favorite: unknown, who = ALICE, org = TEST_OWNER): Promise<Answer> => api('PUT', '/api/chats/view/favorites', { ...model, favorite }, who, org);

  test('are kept per person and per organization, in the order they were added, and never touch the list view', async () => {
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [] });
    expect((await star(CODEX, true)).body).toEqual({ favorites: [CODEX] });
    expect((await star(ROUTER, true)).body).toEqual({ favorites: [CODEX, ROUTER] });
    expect((await star(CODEX, true)).body).toEqual({ favorites: [CODEX, ROUTER] });
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [CODEX, ROUTER] });
    expect((await api('GET', '/api/chats/view/favorites', undefined, BOB)).body).toEqual({ favorites: [] });
    expect((await api('GET', '/api/chats/view/favorites', undefined, DAVE, TEST_STRANGER)).body).toEqual({ favorites: [] });
    expect((await api('GET', '/api/chats/view')).body).toEqual({ view: { groupBy: null, sort: UPDATED, agents: [], sections: NONE } });
    expect((await api('PUT', '/api/chats/view', { groupBy: 'status', agents: ['agentAAAAAA'], favorites: [] })).status).toBe(200);
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [CODEX, ROUTER] });
    expect((await star(CODEX, false)).body).toEqual({ favorites: [ROUTER] });
    expect((await star(CODEX, false)).body).toEqual({ favorites: [ROUTER] });
    expect((await api('GET', '/api/chats/view')).body).toMatchObject({ view: { groupBy: 'status', agents: ['agentAAAAAA'] } });
  });

  test('refuse a body that is not one model and a yes or no, and more than the limit', async () => {
    for (const bad of [{ ...CODEX }, { ...CODEX, favorite: 'yes' }, { connection: 'short', model: 'm', favorite: true }, { connection: CODEX.connection, model: 'a b', favorite: true }, { model: 'm', favorite: true }, 'x', null])
      expect((await api('PUT', '/api/chats/view/favorites', bad)).status).toBe(400);
    for (let at = 0; at < FAVORITE_MODELS_MAX; at += 1) expect((await star({ connection: CODEX.connection, model: `model-${String(at)}` }, true)).status).toBe(200);
    const full = await star(ROUTER, true);
    expect(full.status).toBe(409);
    expect(full.body.error).toBe(`A person keeps ${String(FAVORITE_MODELS_MAX)} favorite models at most. Remove one first.`);
    expect((await star({ connection: CODEX.connection, model: 'model-0' }, true)).status).toBe(200);
    expect((await star({ connection: CODEX.connection, model: 'model-0' }, false)).status).toBe(200);
    expect((await star(ROUTER, true)).status).toBe(200);
    expect(((await api('GET', '/api/chats/view/favorites')).body.favorites as unknown[]).length).toBe(FAVORITE_MODELS_MAX);
  });

  test('two stars at the same time are both kept, and a stored list that cannot be read is no list', async () => {
    await Promise.all([star(CODEX, true), star(ROUTER, true)]);
    expect(((await api('GET', '/api/chats/view/favorites')).body.favorites as unknown[]).length).toBe(2);
    await held.db.execute(sql`UPDATE chat_views SET model_favorites = ${'not json'} WHERE user_id = ${ALICE}`);
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [] });
    await held.db.execute(sql`UPDATE chat_views SET model_favorites = ${JSON.stringify([CODEX, CODEX, { connection: 'x' }, 7])} WHERE user_id = ${ALICE}`);
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [CODEX] });
    expect((await star(ROUTER, true)).body).toEqual({ favorites: [CODEX, ROUTER] });
  });
});

describe('the order of the favorite models', () => {
  const CODEX = { connection: 'connCodex01', model: 'gpt-6.3' };
  const ROUTER = { connection: 'connRouter1', model: 'anthropic/claude-opus-5' };
  const SONNET = { connection: 'connRouter1', model: 'anthropic/claude-sonnet-5' };
  const order = (list: unknown, who = ALICE, org = TEST_OWNER): Promise<Answer> => api('PUT', '/api/chats/view/favorites', { order: list }, who, org);
  const star = (model: object): Promise<Answer> => api('PUT', '/api/chats/view/favorites', { ...model, favorite: true });

  test('is the order a person sends, and keeps every favorite they did not name after it', async () => {
    for (const model of [CODEX, ROUTER, SONNET]) await star(model);
    expect((await order([SONNET, CODEX, ROUTER])).body).toEqual({ favorites: [SONNET, CODEX, ROUTER] });
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [SONNET, CODEX, ROUTER] });
    expect((await order([ROUTER])).body).toEqual({ favorites: [ROUTER, SONNET, CODEX] });
    expect((await order([])).body).toEqual({ favorites: [ROUTER, SONNET, CODEX] });
    expect((await star(CODEX)).body).toEqual({ favorites: [ROUTER, SONNET, CODEX] });
  });

  test('never adds a model that is not a favorite, and is kept per person and per organization', async () => {
    await star(CODEX);
    expect((await order([ROUTER, CODEX])).body).toEqual({ favorites: [CODEX] });
    expect((await order([CODEX], BOB)).body).toEqual({ favorites: [] });
    expect((await order([CODEX], DAVE, TEST_STRANGER)).body).toEqual({ favorites: [] });
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [CODEX] });
  });

  test('refuses an order that is not a list of well formed models, each once, within the limit', async () => {
    await star(CODEX);
    const many = Array.from({ length: FAVORITE_MODELS_MAX + 1 }, (_, at) => ({ connection: CODEX.connection, model: `model-${String(at)}` }));
    for (const bad of [CODEX, 'x', null, [CODEX, CODEX], [CODEX, { connection: 'short', model: 'm' }], [CODEX, 7], many]) {
      const answer = await order(bad);
      expect(answer.status).toBe(400);
      expect(answer.body.error).toBe(`order is a list of up to ${String(FAVORITE_MODELS_MAX)} models {connection, model}, each once, in their new order`);
    }
    expect((await order(many.slice(0, FAVORITE_MODELS_MAX))).status).toBe(200);
    expect((await api('GET', '/api/chats/view/favorites')).body).toEqual({ favorites: [CODEX] });
  });
});

describe('the agent reads and changes them', () => {
  test('a call with no field reads, a call with fields changes and leaves a line with no author', async () => {
    const chat = await start();
    await tag(chat, { status: 'Todo' });
    expect((await asAgent(ours, { chat })).body).toEqual({ tags: { project: null, status: 'Todo', priority: null, labels: [] }, options: { projects: [], statuses: [...DEFAULT_CHAT_STATUSES, 'Todo'], labels: [] }, changed: false });
    expect((await asAgent(ours, { chat, status: 'Done', labels: ['bug'] })).body).toMatchObject({ tags: { status: '✅ Done', labels: ['bug'] }, options: { statuses: [...DEFAULT_CHAT_STATUSES, 'Todo'], labels: ['bug'] }, changed: true });
    expect((await lines(chat)).at(-1)).toMatchObject({ author: null, event: { kind: 'tags', status: { from: 'Todo', to: '✅ Done' } } });
    expect(await tagsOf(chat)).toEqual({ project: null, status: '✅ Done', priority: null, labels: ['bug'] });
  });

  test('only the chat’s own agent, and a bad field is refused', async () => {
    const chat = await start();
    expect((await asAgent(theirs, { chat, status: 'Done' })).status).toBe(404);
    expect((await asAgent(ours, { chat: 'nochat00001', status: 'Done' })).status).toBe(404);
    expect((await asAgent(ours, { chat, labels: 'bug' })).status).toBe(400);
    expect((await asAgent(ours, { status: 'Done' })).status).toBe(400);
    expect(await tagsOf(chat)).toEqual({ project: null, status: null, priority: null, labels: [] });
  });

  test('the agent never changes the project: a call that names it is refused whole, and a person still sets it', async () => {
    const chat = await start();
    await tag(chat, { project: 'Website' });
    for (const project of ['Metro', 'website', null]) {
      const refused = await asAgent(ours, { chat, project, status: 'Done' });
      expect([refused.status, refused.body.error]).toEqual([403, 'An agent cannot change the project of a chat. A person sets it on metro.box.']);
    }
    expect(await tagsOf(chat)).toEqual({ project: 'Website', status: null, priority: null, labels: [] });
    expect((await asAgent(ours, { chat, status: 'Done', priority: 'High', labels: ['bug'] })).body).toMatchObject({ tags: { project: 'Website', status: '✅ Done', priority: 'High', labels: ['bug'] }, changed: true });
    expect((await asAgent(ours, { chat })).body).toMatchObject({ tags: { project: 'Website' }, changed: false });
  });

  test('stops after too many changes in an hour, and still reads', async () => {
    const chat = await start();
    for (let at = 0; at < TAG_CHANGES_PER_HOUR; at += 1) expect((await asAgent(ours, { chat, status: `Step ${String(at)}` })).status).toBe(200);
    const refused = await asAgent(ours, { chat, status: 'One more' });
    expect([refused.status, refused.body.code]).toEqual([429, 'tag_limit']);
    expect((await asAgent(ours, { chat })).body).toMatchObject({ tags: { status: `Step ${String(TAG_CHANGES_PER_HOUR - 1)}` } });
    now += 61 * 60_000;
    expect((await asAgent(ours, { chat, status: 'One more' })).status).toBe(200);
  });
});
