import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { accountId } from '../src/db/account-ids.ts';
import { memberships, organizations, users } from '../src/db/schema.ts';
import { handleNewsRequest } from '../src/news.ts';
import { bearer, request, serve, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
let held: TestDb;
let server: Server;
let url: string;

async function join(organization: string, userId: string, day: string): Promise<void> {
  const createdAt = Date.parse(`${day}T18:00:00Z`);
  await held.db.insert(memberships).values({ id: accountId('om', createdAt), organization, userId, role: 'member', createdAt, updatedAt: createdAt });
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const running = await serve((req, res) => handleNewsRequest(req, res, { keys, db: () => held.db }));
  server = running.server;
  url = `${running.base}/api/news`;
  await held.db.insert(organizations).values([TEST_OWNER, TEST_STRANGER].map((id) => ({ id, slug: id, createdAt: 'x', updatedAt: 'x' })));
  await held.db.insert(users).values([ALICE, BOB].map((id) => ({ id, updatedAt: 'x' })));
  await join(TEST_OWNER, ALICE, '2026-12-01');
  await join(TEST_OWNER, BOB, '2026-12-30');
  await join(TEST_STRANGER, ALICE, '2026-12-01');
}, PGLITE_START_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

const member = (sub = ALICE, org = TEST_OWNER): Promise<string> => bearer({ sub, org_id: org, role: 'member' });

async function read(token: string, id?: number): Promise<{ news: { id: number; date: string }[]; read: number }> {
  const reply = id === undefined ? await request(url, 'GET', token) : await request(url, 'PUT', token, { id });
  expect(reply.status).toBe(200);
  return reply.json();
}

test('only a current member can read or advance a marker, with a positive change number', async () => {
  expect((await fetch(url)).status).toBe(401);
  const outsider = await member(BOB, TEST_STRANGER);
  expect((await request(url, 'GET', outsider)).status).toBe(403);
  expect((await request(url, 'PUT', outsider, { id: 1 })).status).toBe(403);
  for (const id of [0, -1, 1.5, '1', null]) expect((await request(url, 'PUT', await member(), { id })).status).toBe(400);
});

test('a visit on another device advances only this membership up to the displayed change, never backwards or into the future', async () => {
  const phone = await member();
  const { news, read: start } = await read(phone);
  expect(start).toBe(0);
  const latest = news[0]!.id;
  for (let i = 1; i < news.length; i += 1) {
    expect(news[i]!.id).toBeLessThan(news[i - 1]!.id);
    expect(news[i]!.date <= news[i - 1]!.date).toBe(true);
  }
  expect((await read(phone, latest - 1)).read).toBe(latest - 1);
  const desktop = await member();
  const next = await read(desktop);
  expect(next.news.filter((change) => change.id > next.read)).toEqual([news[0]!]);
  expect((await read(desktop, latest)).read).toBe(latest);
  expect((await read(phone, 1)).read).toBe(latest);
  expect((await read(phone, latest + 100)).read).toBe(latest);
  expect((await read(phone)).read).toBe(latest);
  expect((await read(await member(ALICE, TEST_STRANGER))).read).toBe(0);
  const bob = await read(await member(BOB));
  expect(bob.news.filter((change) => change.id > bob.read)).toEqual(news.filter((change) => change.date >= '2026-12-30'));
});
