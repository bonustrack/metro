import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { handleAdminApiRequest, type AdminApiDeps } from '../src/admin.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { sealBody } from '../src/chats/model.ts';
import { handleSharedChatsRequest } from '../src/chats/shared.ts';
import { accountId } from '../src/db/account-ids.ts';
import * as s from '../src/db/schema.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { enrolled } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';
import { memoryUsers } from './users-fake.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const CAROL = 'user_01CAROL';
const DAVE = 'user_01DAVE';
const GINA = 'user_01GINA';
const OPERATOR = 'user_01OPERATOR';
const AGENT = 'agent000001';
const CHAT = 'chat0000001';
const ASKED = 'message0001';
const REPLY = 'message0002';
const SILENT = 'message0003';
const NOW = Date.parse('2026-12-29T09:00:00.000Z');
const WORDS = 'Something nobody should read';

let held: TestDb;
let server: Server;
let base = '';
const operatorBefore = process.env.OPERATOR_USER_ID;
const seal = randomBytes(32);
const signer = { kid: 'chat-key', privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

async function call(method: string, path: string, body: unknown, sub: string | null, org: string | null = TEST_OWNER): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (sub !== null) headers.authorization = await bearer({ sub, org_id: org ?? undefined, role: org === null ? undefined : 'member' });
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const report = (sub: string | null, message = REPLY, body: unknown = { reason: 'offensive' }, org: string | null = TEST_OWNER): Promise<Answer> => call('POST', `/api/chats/${CHAT}/messages/${message}/report`, body, sub, org);
const guestReport = (sub: string | null): Promise<Answer> => call('POST', `/api/shared/chats/${CHAT}/messages/${REPLY}/report`, { reason: 'dangerous' }, sub, null);
const reports = async (): Promise<Record<string, unknown>[]> => (await call('GET', '/api/admin/reports', undefined, OPERATOR)).body.reports as Record<string, unknown>[];

async function message(id: string, seq: number, role: 'user' | 'assistant', body: unknown): Promise<void> {
  await held.db.insert(s.chatMessages).values({ id, chat: CHAT, seq, role, author: role === 'user' ? ALICE : null, body: sealBody({ seal, signer }, TEST_OWNER, CHAT, id, body), at: NOW });
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  process.env.OPERATOR_USER_ID = OPERATOR;
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => seal, signer: () => signer, now: () => NOW };
  const admin = { keys, users: memoryUsers(), reports: { db: () => held.db, seal: () => seal } } as unknown as AdminApiDeps;
  ({ server, base } = await serve((req, res) => handleAdminApiRequest(req, res, admin) || handleSharedChatsRequest(req, res, chats) || handleChatsApiRequest(req, res, chats)));
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.client.exec('TRUNCATE chat_tags, chats CASCADE');
  for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (${org}, ${org}, ${org.toLowerCase()}, 'now', 'now')`);
  for (const [user, org] of [[ALICE, TEST_OWNER], [BOB, TEST_OWNER], [CAROL, TEST_OWNER], [DAVE, TEST_STRANGER], [GINA, null]] as const) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${user}, ${`${user.toLowerCase()}@example.com`}, 'now')`);
    if (org !== null) await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${org}, ${user}, 'member', 0, 0)`);
  }
  await enrolled(held.db, AGENT, TEST_OWNER);
  await held.db.insert(s.chats).values({ id: CHAT, owner: TEST_OWNER, agent: AGENT, createdBy: ALICE, title: 'v1.sealed', shared: 'private', createdAt: NOW, updatedAt: NOW });
  await held.db.insert(s.chatMembers).values([
    { chat: CHAT, userId: BOB, addedBy: ALICE, addedAt: NOW, access: 'read' },
    { chat: CHAT, userId: GINA, addedBy: ALICE, addedAt: NOW, access: 'read', guest: true },
  ]);
  await message(ASKED, 1, 'user', { text: 'The private question' });
  await message(REPLY, 2, 'assistant', { parts: [{ type: 'text', text: WORDS }], state: 'done' });
  await message(SILENT, 3, 'assistant', { parts: [], state: 'done' });
  await openAgents(held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  if (operatorBefore === undefined) delete process.env.OPERATOR_USER_ID;
  else process.env.OPERATOR_USER_ID = operatorBefore;
  server.close();
  await held.close();
});

describe('reporting a reply', () => {
  test('the operator sees the reply, the reason and the time only, and the text is sealed in the database', async () => {
    expect(await report(ALICE)).toEqual({ status: 200, body: { reported: true } });
    const [row] = await held.db.select().from(s.chatReports);
    expect(row).toMatchObject({ owner: TEST_OWNER, chat: CHAT, message: REPLY, userId: ALICE, reason: 'offensive' });
    expect(row?.body).not.toContain(WORDS);
    expect(await reports()).toEqual([{ id: row?.id, reason: 'offensive', text: WORDS, at: NOW }]);
  });

  test('a reader and a guest who only reads can report, and the same person twice makes one report', async () => {
    expect((await report(BOB)).status).toBe(200);
    expect((await report(BOB, REPLY, { reason: 'other' })).status).toBe(200);
    expect((await guestReport(GINA)).status).toBe(200);
    expect((await reports()).map((one) => one.reason).sort()).toEqual(['dangerous', 'offensive']);
  });

  test('nobody else can: a member the chat is not shared with, another organization, a stranger on the guest route, no sign-in', async () => {
    expect((await report(CAROL)).status).toBe(404);
    expect((await report(DAVE, REPLY, { reason: 'other' }, TEST_STRANGER)).status).toBe(404);
    expect((await guestReport(DAVE)).status).toBe(404);
    expect((await report(null)).status).toBe(401);
    expect((await guestReport(null)).status).toBe(401);
    expect(await reports()).toEqual([]);
  });

  test('only a reply with text and a known reason is taken', async () => {
    expect((await report(ALICE, ASKED)).status).toBe(404);
    expect((await report(ALICE, 'message0009')).status).toBe(404);
    expect((await report(ALICE, SILENT)).status).toBe(400);
    expect((await report(ALICE, REPLY, { reason: 'boring' })).status).toBe(400);
    expect((await report(ALICE, REPLY, {})).status).toBe(400);
    expect(await reports()).toEqual([]);
  });

  test('only the operator reads and removes reports', async () => {
    await report(ALICE);
    const id = String((await reports())[0]?.id);
    expect((await call('GET', '/api/admin/reports', undefined, ALICE)).status).toBe(403);
    expect((await call('DELETE', `/api/admin/reports/${id}`, undefined, ALICE)).status).toBe(403);
    expect((await call('DELETE', `/api/admin/reports/${id}`, undefined, OPERATOR)).status).toBe(200);
    expect((await call('DELETE', `/api/admin/reports/${id}`, undefined, OPERATOR)).status).toBe(404);
    expect(await reports()).toEqual([]);
  });

  test('a report outlives the account that made it without its name, and goes with its chat', async () => {
    await report(BOB);
    await held.db.execute(sql`DELETE FROM users WHERE id = ${BOB}`);
    expect((await held.db.select().from(s.chatReports)).map((row) => row.userId)).toEqual([null]);
    await held.db.execute(sql`DELETE FROM chats WHERE id = ${CHAT}`);
    expect(await reports()).toEqual([]);
  });
});
