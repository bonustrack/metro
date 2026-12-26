import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import type { Database } from '@metro-labs/connectors/db/database';
import { WORKER_MODEL, WORKER_MODELS_PATH, WORKER_SCOPE_HEADER } from '@metro-labs/core/worker-choice';
import { modelCalls } from '@metro-labs/connectors/db/schema';
import { noteUsage } from '@metro-labs/inference/usage';
import { memberships, users } from '@metro-labs/connectors/db/member-schema';
import { itemGrants, roles } from '@metro-labs/connectors/db/role-schema';
import { resetGatewayState } from '@metro-labs/inference/gateway';
import { quietProviderText } from '@metro-labs/inference/failures';
import { addBox, addConnection, addKey, addRemote, listen, OWNER, PGLITE_START_MS, setRoute, startApp, testDb, type TestApp } from './helpers.ts';

const BOX = 'agent000001';
const REMOTE = 'remote00001';
const ROUTED = 'connRouted1';
const PICKED = 'connPicked1';
const AT = Date.parse('2026-12-09T09:00:00.000Z');
const BOSS = 'user_01CHATBOSS';
const PLAIN = 'user_01CHATPLAIN';
const GATED = 'user_01CHATGATED';
const GONE = 'user_01CHATGONE';
const SEATS: Record<string, string> = { [BOSS]: 'om_01CHATSEAT000000000000000A', [PLAIN]: 'om_01CHATSEAT000000000000000B', [GATED]: 'om_01CHATSEAT000000000000000C' };
const EVERYONE = 'role_01CHATEVERYONE00000000000';

interface Seen {
  model: string;
  key: unknown;
  users: unknown;
  scope: unknown;
}

const seen: Seen[] = [];
const EXTRA = 'connExtra01';
const EXTRA_MODEL = 'claude-opus-5-10';
const CHOICE = `anthropic:${EXTRA_MODEL}`;
const AGENT = { [WORKER_SCOPE_HEADER]: 'agent' };
let lists = 0;

function list(url: string, init?: RequestInit): Promise<Response> {
  lists++;
  if (url.endsWith(':fetchAvailableModels')) return Promise.resolve(Response.json({ models: { 'gemini-4-pro': {} } }));
  if (!url.includes('anthropic.com/')) throw new Error('Unexpected provider');
  const extra = new Headers(init?.headers).get('x-api-key') === 'standin-extra';
  return Promise.resolve(Response.json({ data: [{ id: extra ? EXTRA_MODEL : 'claude-opus-5-5' }] }));
}

function answer(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const model = String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: unknown }).model);
    seen.push({ model, key: req.headers['x-api-key'], users: req.headers['x-metro-chat-users'], scope: req.headers[WORKER_SCOPE_HEADER] });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: `from ${model}` }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 } }));
  });
}

let held: { db: Database; client: PGlite };
let upstream: { server: import('node:http').Server; base: string };
let app: TestApp;
let boxToken = '';

async function seedPeople(db: Database): Promise<void> {
  await db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${OWNER}, 'acme', 'now', 'now') ON CONFLICT DO NOTHING`);
  await db.insert(users).values(Object.keys(SEATS).map((id) => ({ id, updatedAt: 'now' }))).onConflictDoNothing();
  await db.insert(memberships).values(Object.entries(SEATS).map(([userId, id]) => ({ id, organization: OWNER, userId, role: userId === BOSS ? ('admin' as const) : ('member' as const), createdAt: AT, updatedAt: AT })));
  await db.insert(roles).values({ id: EVERYONE, owner: OWNER, name: 'Everyone', builtin: 'everyone', createdAt: AT, updatedAt: AT });
  await db.insert(itemGrants).values({ id: 'grantgated1', owner: OWNER, gateway: true, member: SEATS[GATED], createdAt: AT });
}

beforeAll(async () => {
  quietProviderText();
  held = await testDb();
  upstream = await listen(answer);
}, PGLITE_START_MS);

beforeEach(async () => {
  resetGatewayState();
  await held.client.exec('TRUNCATE "model_calls", "model_routes", "model_connections", "agent_tokens", "agent_keys", "agents", "organizations" CASCADE');
  seen.length = 0;
  lists = 0;
  await seedPeople(held.db);
  boxToken = await addBox(held.db, BOX);
  await addRemote(held.db, REMOTE);
  await addConnection(held.db, ROUTED, 'anthropic', { kind: 'key', apiKey: 'sk-ant-routed' });
  await addConnection(held.db, PICKED, 'anthropic', { kind: 'key', apiKey: 'sk-ant-picked' });
  await setRoute(held.db, { primary: { connection: ROUTED, model: 'claude-sonnet-5-5' }, fallbacks: [{ connection: PICKED, model: 'claude-opus-5-5' }] });
  app = await startApp(held.db, { anthropicBase: upstream.base }, list);
});

afterEach(async () => {
  await app.deps.calls.drain();
  await app.close();
});

afterAll(async () => {
  upstream.server.close();
  await held.client.close();
});

const PICK = { 'x-metro-model': `${PICKED}/claude-opus-5-9` };

async function ask(headers: Record<string, string>, token = boxToken, model = 'claude-sonnet-5-5'): Promise<string> {
  const res = await fetch(`${app.base}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify({ model, max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }),
  });
  expect(res.status).toBe(200);
  await res.text();
  return seen.at(-1)?.model ?? '';
}

const chat = (people: string[]): Record<string, string> => ({ ...PICK, 'x-metro-chat-users': people.join(',') });

describe('the model picked for a chat and the people it answers', () => {
  test('is used when every person the chat answers may use the gateway, or is an admin', async () => {
    expect(await ask(PICK)).toBe('claude-opus-5-9');
    for (const people of [[BOSS], [GATED], [BOSS, GATED]]) expect(await ask(chat(people))).toBe('claude-opus-5-9');
  });

  test("is not used when someone the chat answers may not use the gateway or is no longer a member: the route's own model answers", async () => {
    for (const people of [[PLAIN], [GATED, PLAIN], [BOSS, GONE]]) expect(await ask(chat(people))).toBe('claude-sonnet-5-5');
    expect(seen.map((one) => one.key)).toEqual(['sk-ant-routed', 'sk-ant-routed', 'sk-ant-routed']);
  });

  test('a gateway shared with Everyone lets every member pick', async () => {
    await held.db.insert(itemGrants).values({ id: 'granteveryo', owner: OWNER, gateway: true, role: EVERYONE, createdAt: AT });
    expect(await ask(chat([PLAIN]))).toBe('claude-opus-5-9');
  });

  test('a guest who writes in a chat counts as Everyone: no pick without a gateway shared with Everyone, and never as a member', async () => {
    const guest = 'user_01OUTSIDEGUEST';
    await held.client.query("INSERT INTO chats (id, owner, agent, created_by, title, created_at, updated_at) VALUES ('chat0000001', $1, $2, $3, 'sealed', 0, 0)", [OWNER, BOX, BOSS]);
    await held.client.query("INSERT INTO chat_members (chat, user_id, added_by, added_at, access, guest) VALUES ('chat0000001', $1, $2, 0, 'write', true)", [guest, BOSS]);
    expect(await ask(chat([guest]))).toBe('claude-sonnet-5-5');
    expect((await browse(forChat(guest))).status).toBe(403);
    expect(await ask(chat([GATED, guest]))).toBe('claude-sonnet-5-5');
    await held.db.insert(itemGrants).values({ id: 'granteveryo', owner: OWNER, gateway: true, role: EVERYONE, createdAt: AT });
    expect(await ask(chat([guest]))).toBe('claude-opus-5-9');
    expect((await browse(forChat(guest))).status).toBe(200);
    await held.client.query("UPDATE chat_members SET access = 'read' WHERE user_id = $1", [guest]);
    expect((await browse(forChat(guest))).status).toBe(403);
    expect(await ask(chat([guest]))).toBe('claude-sonnet-5-5');
  });

  test('an empty or malformed list names nobody, and the list never reaches the provider', async () => {
    for (const value of ['', ' , ', `${PLAIN},../x`]) expect(await ask({ ...PICK, 'x-metro-chat-users': value })).toBe('claude-opus-5-9');
    expect(seen.every((one) => one.users === undefined)).toBe(true);
  });

  test('only a box names the people of a chat: an access key with the list keeps its pick', async () => {
    const key = await addKey(held.db, REMOTE, ['gateway']);
    expect(await ask(chat([PLAIN]), key.key, 'metro')).toBe('claude-opus-5-9');
    expect(seen.at(-1)?.users).toBeUndefined();
  });
});

type HeadersIn = Record<string, string>;
const forChat = (...users: string[]): HeadersIn => ({ 'x-metro-chat': 'chat0000001', 'x-metro-chat-users': users.join(',') });
const post = (path: string, headers: HeadersIn, body: unknown): Promise<Response> => fetch(`${app.base}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${boxToken}`, ...headers }, body: JSON.stringify(body),
});
const browse = (headers: HeadersIn, body: unknown = {}): Promise<Response> => post(WORKER_MODELS_PATH, headers, body);
const run = (headers: HeadersIn, content: unknown = `Metro model: ${CHOICE}\nDo the task`, model = WORKER_MODEL): Promise<Response> =>
  post('/v1/messages', { 'x-claude-code-agent-id': 'worker-1', ...headers }, { model, max_tokens: 64, messages: [{ role: 'user', content }], tools: [{ name: 'Read' }] });
const addExtra = (): Promise<void> => addConnection(held.db, EXTRA, 'anthropic', { kind: 'key', apiKey: 'standin-extra' });

describe('choosing an exact worker model on the gateway', () => {
  test('a private chat names its people but no chat, and is allowed by the same rule', async () => {
    const only = (user: string): HeadersIn => ({ 'x-metro-chat-users': user });
    expect((await browse(only(BOSS))).status).toBe(200);
    expect((await browse(only(PLAIN))).status).toBe(403);
    expect((await browse({ ...only(BOSS), 'x-metro-chat': 'bad' })).status).toBe(403);
    expect((await browse({ ...AGENT, ...only(BOSS) })).status).toBe(403);
  });

  test('refuses missing, malformed, mixed and revoked identities before listing or starting, including direct messages without preflight', async () => {
    const key = await addKey(held.db, REMOTE, ['gateway']);
    for (const headers of [{}, { ...AGENT, authorization: `Bearer ${key.key}` }, forChat(), forChat(PLAIN), forChat(GONE), forChat(BOSS, PLAIN), forChat(GATED, 'invalid'), { ...AGENT, ...forChat(PLAIN) }]) {
      expect((await browse(headers)).status).toBe(403);
      expect((await run(headers)).status).not.toBe(200);
    }
    expect((await run(forChat(PLAIN), 'task', 'claude-opus-5-5')).status).toBe(403);
    expect((await run(forChat(PLAIN), 'task', 'claude-sonnet-5-5')).status).toBe(200);
    expect(seen.map((one) => one.model)).toEqual(['claude-sonnet-5-5']);
    expect(lists).toBe(0);
  });

  test('sees an added account, checks the grant again after preflight, and attributes only the selected model', async () => {
    const chatHeaders = forChat(BOSS, GATED);
    expect(await (await browse(chatHeaders)).text()).not.toContain(CHOICE);
    await addExtra();
    const search = await (await browse(chatHeaders)).text();
    expect(search).toContain(CHOICE);
    expect(search).not.toContain('standin-extra');
    expect(search).not.toContain(EXTRA);
    expect((await browse(chatHeaders, { check: CHOICE })).status).toBe(200);
    await held.client.query('DELETE FROM item_grants WHERE member = $1', [SEATS[GATED]]);
    expect((await run(chatHeaders)).status).toBe(403);
    expect((await run({ ...forChat(BOSS), ...PICK })).status).toBe(200);
    expect((await run(AGENT)).status).toBe(200);
    expect(seen).toEqual(Array.from({ length: 2 }, () => ({ model: EXTRA_MODEL, key: 'standin-extra', users: undefined, scope: undefined })));
    await app.deps.calls.drain();
    const rows = await held.db.select().from(modelCalls);
    expect(rows.map((row) => [row.connection, row.model, row.kind])).toEqual([[EXTRA, EXTRA_MODEL, 'subagent'], [EXTRA, EXTRA_MODEL, 'subagent']]);
    await held.client.query('UPDATE model_connections SET secret = NULL WHERE id = $1', [EXTRA]);
    expect(await (await browse(AGENT)).text()).toContain('Signed out');
    expect((await run(AGENT)).status).toBe(400);
    expect(seen).toHaveLength(2);
  });

  test('never substitutes for an unknown, ambiguous or missing model or a marker sent from the main thread', async () => {
    const line = `Metro model: ${CHOICE}`;
    for (const prompt of ['task', 'Metro model: anthropic:claude-elsewhere', [{ type: 'text', text: line }, { type: 'text', text: line }]]) {
      expect((await run(AGENT, prompt)).status).toBe(400);
    }
    expect((await post('/v1/messages', { ...AGENT, ...PICK }, { model: WORKER_MODEL, messages: [{ role: 'user', content: line }] })).status).toBe(403);
    expect(seen).toEqual([]);
  });

  test('shows held and direct Gemini models as unavailable, not as leaders, and refuses both on dispatch', async () => {
    await addExtra();
    await addConnection(held.db, 'gemini00001', 'gemini', { kind: 'gemini', accessToken: 'standin', refreshToken: 'test', expiresAt: Date.now() + 3_600_000, project: 'test-project' });
    noteUsage(EXTRA, { at: new Date().toISOString(), note: null, windows: [{ label: 'Weekly', used: 1, detail: null, resetAt: new Date(Date.now() + 60_000).toISOString() }] });
    const result = await (await browse(AGENT)).json() as { leaders: { choice: string }[]; matches: { choice: string; unavailable: string | null }[] };
    expect(result.leaders.map((choice) => choice.choice)).toEqual(['anthropic:claude-opus-5-5']);
    for (const [choice, reason] of [[CHOICE, 'Weekly'], ['gemini:gemini-4-pro', 'agy']] as const) {
      expect(result.matches.find((row) => row.choice === choice)?.unavailable).toContain(reason);
      const response = await run(AGENT, `Metro model: ${choice}\nTask`);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain(reason);
    }
    expect(seen).toEqual([]);
  });
});
