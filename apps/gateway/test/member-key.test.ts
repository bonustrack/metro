import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import type { TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import { memberships, users } from '@metro-labs/connectors/db/member-schema';
import { createMemberToken } from '@metro-labs/connectors/db/member-tokens';
import { itemGrants, roles } from '@metro-labs/connectors/db/role-schema';
import { modelCalls } from '@metro-labs/connectors/db/schema';
import { addConnection, listen, OWNER, PGLITE_START_MS, setRoute, startApp, testDb, type TestApp } from './helpers.ts';

const CONN = 'conn0000001';
const AT = Date.parse('2026-12-09T09:00:00.000Z');
const BOSS = 'user_01GATEWAYBOSS';
const PLAIN = 'user_01GATEWAYPLAIN';
const SEATS: Record<string, string> = { [BOSS]: 'om_01GATEWAYSEAT000000000000A', [PLAIN]: 'om_01GATEWAYSEAT000000000000B' };
const EVERYONE = 'role_01GATEWAYEVERYONE00000000';

const seen: string[] = [];

function answer(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    seen.push(String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: unknown }).model));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'hi' }], model: 'claude-sonnet-5-5', usage: { input_tokens: 3, output_tokens: 1 } }));
  });
}

let held: { db: Database; client: PGlite };
let upstream: { server: import('node:http').Server; base: string };
let app: TestApp;

async function seedPeople(db: Database): Promise<void> {
  await db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${OWNER}, 'acme', 'now', 'now') ON CONFLICT DO NOTHING`);
  await db.insert(users).values([{ id: BOSS, name: 'Bea Boss', updatedAt: 'now' }, { id: PLAIN, email: 'plain@acme.test', updatedAt: 'now' }]).onConflictDoNothing();
  await db.insert(memberships).values(Object.entries(SEATS).map(([userId, id]) => ({ id, organization: OWNER, userId, role: userId === BOSS ? ('admin' as const) : ('member' as const), createdAt: AT, updatedAt: AT })));
  await db.insert(roles).values({ id: EVERYONE, owner: OWNER, name: 'Everyone', builtin: 'everyone', createdAt: AT, updatedAt: AT });
}

const keyFor = async (user: string, scopes: TokenScope[]): Promise<{ key: string; id: string }> => {
  const made = await createMemberToken(held.db, { owner: OWNER, membership: SEATS[user] ?? '', label: 'Laptop', now: AT, scopes });
  return { key: made.token, id: made.row.id };
};

const shareGateway = (subject: { role: string } | { member: string }): Promise<unknown> => held.db.insert(itemGrants).values({ id: `g${String(Math.random()).slice(2, 12)}`, owner: OWNER, gateway: true, ...subject, createdAt: AT });

const ask = (key: string, model = 'metro'): Promise<Response> =>
  fetch(`${app.base}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': key }, body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'hello' }] }) });

async function rows(): Promise<(typeof modelCalls.$inferSelect)[]> {
  await app.deps.calls.drain();
  return held.db.select().from(modelCalls);
}

beforeAll(async () => {
  held = await testDb();
  upstream = await listen(answer);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.client.exec('TRUNCATE "model_calls", "model_routes", "model_connections", "organizations" CASCADE');
  seen.length = 0;
  await seedPeople(held.db);
  await addConnection(held.db, CONN, 'anthropic', { kind: 'key', apiKey: 'sk-ant-api-test-0001' });
  await setRoute(held.db, { primary: { connection: CONN, model: 'claude-sonnet-5-5' }, fallbacks: [] });
  app = await startApp(held.db, { anthropicBase: upstream.base });
});

afterEach(async () => {
  await app.deps.calls.drain();
  await app.close();
});

afterAll(async () => {
  upstream.server.close();
  await held.client.close();
});

describe('a member key on gateway.metro.box', () => {
  test('without the gateway grant it is refused and reaches no provider; with it, the organization route answers', async () => {
    const plain = await keyFor(PLAIN, ['gateway']);
    expect((await ask(plain.key)).status).toBe(401);
    expect(seen).toEqual([]);
    await shareGateway({ role: EVERYONE });
    expect((await ask(plain.key)).status).toBe(200);
    expect((await ask(plain.key, 'metro-workers')).status).toBe(200);
    expect((await ask(plain.key, 'claude-opus-5-5')).status).toBe(400);
    expect(seen).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5']);
  });

  test('the grant is checked on every request, so a removed grant stops the key at once', async () => {
    const plain = await keyFor(PLAIN, ['gateway']);
    await shareGateway({ member: SEATS[PLAIN] ?? '' });
    expect((await ask(plain.key)).status).toBe(200);
    await held.db.delete(itemGrants);
    expect((await ask(plain.key)).status).toBe(401);
  });

  test('an admin needs no grant, and a key without the gateway scope is refused', async () => {
    expect((await ask((await keyFor(BOSS, ['gateway'])).key)).status).toBe(200);
    await shareGateway({ role: EVERYONE });
    expect((await ask((await keyFor(PLAIN, ['connectors', 'memory'])).key)).status).toBe(401);
  });

  test('a call is logged with the person, the key and a readable name, never an agent', async () => {
    const plain = await keyFor(PLAIN, ['gateway']);
    await shareGateway({ role: EVERYONE });
    await (await ask(plain.key)).text();
    const [row] = await rows();
    expect(row).toMatchObject({ owner: OWNER, agent: null, userId: PLAIN, agentName: 'plain@acme.test', origin: 'key', token: plain.id, kind: 'external', connection: CONN, outcome: 'ok', status: 200 });
  });
});
