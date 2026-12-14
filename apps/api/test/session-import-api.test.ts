import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { handleAgentSessionsRequest, sessionSavers, type AgentSessionsDeps } from '../src/sessions/agent-api.ts';
import { handleSessionImportRequest } from '../src/sessions/import-api.ts';
import { handleSessionPagesRequest, type SessionPagesDeps } from '../src/sessions/page-api.ts';
import { bearer, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ADMIN = 'user_01ADMIN';
const MEMBER = 'user_01MEMBER';
const OUTSIDER = 'user_01OUTSIDER';
const AGENT = 'agent000001';
const SESSION = 'b1f0c2d4-1111-4222-8333-444455556666';
const CHAT_SESSION = 'c2c2c2c2-2222-4222-8333-444455556666';
const WORKER = 'a1b2c3';
const BOUNDARY = JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-01T10:30:00.000Z' });

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let agent: SignedAgent;
const sealKey = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const admin = { sub: ADMIN, role: 'admin' as const };
const member = { sub: MEMBER, role: 'member' as const };
const outsider = { sub: OUTSIDER, role: 'member' as const };
type Who = typeof admin | typeof member;

const line = (i: number, text: string): string => JSON.stringify({ type: i % 2 === 0 ? 'user' : 'assistant', timestamp: new Date(Date.parse('2026-12-01T10:00:00.000Z') + i * 1000).toISOString(), message: { content: text } });

function transcript(lines: number, boundaryAt: number | null): Buffer {
  const out = [line(0, 'Restore the tracker')];
  for (let i = 1; i < lines; i += 1) out.push(i === boundaryAt ? BOUNDARY : line(i, `step ${String(i)} ${randomBytes(80).toString('hex')}`));
  return Buffer.from(`${out.join('\n')}\n`);
}

const chunksIn = (bytes: Buffer, from: number, to: number): { seq: number; data: string }[] =>
  Array.from({ length: to - from }, (_, i) => ({ seq: from + i, data: bytes.subarray((from + i) * CHUNK, (from + i + 1) * CHUNK).toString('base64') }));

async function call(method: string, path: string, who: Who, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, { method, headers: { authorization: await bearer({ sub: who.sub, org_id: TEST_OWNER, role: who.role }), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json()) as Record<string, unknown>) : { text: await res.text() } };
}

const importPath = (session = SESSION): string => `/api/agents/${AGENT}/sessions/${session}/import`;
const piece = (bytes: Buffer, from: number, to: number, last = false, session = SESSION): Promise<{ status: number; body: Record<string, unknown> }> =>
  call('POST', importPath(session), admin, { chunks: chunksIn(bytes, from, to), ...(last ? { size: bytes.length } : {}) });

async function raw(session = SESSION): Promise<Buffer> {
  const res = await fetch(`${base}/api/agents/${AGENT}/sessions/${session}/raw`, { headers: { authorization: await bearer({ sub: ADMIN, org_id: TEST_OWNER, role: 'admin' }) } });
  return Buffer.from(await res.arrayBuffer());
}

async function rowOf(session = SESSION): Promise<Record<string, unknown> | undefined> {
  const rows = (await held.db.execute(sql`SELECT kind, chat, size, compact_at, deleted_at FROM agent_sessions WHERE session = ${session} AND parent IS NULL`)) as unknown as { rows: Record<string, unknown>[] };
  return rows.rows[0];
}

async function save(path: string, bytes: Buffer, extra: Record<string, unknown> = {}): Promise<void> {
  const res = await agentCall({ base, host } as never, agent, '/api/agents/sessions/save', { files: [{ path, size: bytes.length, chunks: chunksIn(bytes, 0, chunkCount(bytes.length)), ...extra }] }, Date.now());
  expect(res.status).toBe(200);
}

async function startChat(by: string, shared: 'private' | 'organization'): Promise<string> {
  const res = await fetch(`${base}/api/chats`, { method: 'POST', headers: { authorization: await bearer({ sub: by, org_id: TEST_OWNER, role: 'member' }), 'content-type': 'application/json' }, body: JSON.stringify({ agent: AGENT, text: 'Hello' }) });
  const chat = ((await res.json()) as { chat: { id: string } }).chat.id;
  if (shared === 'organization') await held.db.execute(sql`UPDATE chats SET shared = 'organization' WHERE id = ${chat}`);
  return chat;
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal: () => sealKey, signer: () => ({ kid: 'chat-key', privateKey: pair.privateKey }), now: () => Date.now() };
  const saving: AgentSessionsDeps = { db: () => held.db, seal: () => sealKey, now: () => Date.now(), saves: sessionSavers('*'), identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => Date.now()), auth: new AgentAuth('', () => Date.now()) };
  const pages: SessionPagesDeps = { keys, db: () => held.db, seal: () => sealKey, now: () => Date.now(), saves: sessionSavers('*') };
  server = createServer((req, res) => {
    if (!handleAgentSessionsRequest(req, res, saving) && !handleSessionImportRequest(req, res, pages) && !handleSessionPagesRequest(req, res, pages) && !handleChatsApiRequest(req, res, chats)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve));
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  base = `http://${host}`;
  saving.auth = new AgentAuth(host, () => Date.now());
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'import', 'now', 'now'), ('org_01OTHER', 'other', 'now', 'now')`);
  for (const [user, role] of [[ADMIN, 'admin'], [MEMBER, 'member'], [OUTSIDER, 'member']] as const) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${user}, ${`${user}@example.com`}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, ${role}, 0, 0)`);
  }
  agent = await enrolled(held.db, AGENT, TEST_OWNER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('importing a session file in pieces', () => {
  test('pieces in any order and sent twice land once; the last one sets the size, the title and the last compact boundary', async () => {
    const bytes = transcript(8000, 6000);
    const count = chunkCount(bytes.length);
    expect(count).toBeGreaterThan(5);
    expect((await piece(bytes, 3, 5)).body).toEqual({ session: SESSION, received: 2 });
    expect((await piece(bytes, 0, 3)).status).toBe(200);
    expect((await piece(bytes, 3, 5)).status).toBe(200);
    expect(await rowOf()).toMatchObject({ kind: 'other', size: 0 });
    const done = await piece(bytes, 5, count, true);
    expect(done.body).toEqual({ session: SESSION, size: bytes.length });
    expect((await raw()).equals(bytes)).toBe(true);
    const at = bytes.indexOf(BOUNDARY);
    expect(await rowOf()).toMatchObject({ kind: 'other', chat: null, size: bytes.length, compact_at: at });
    const [listed] = (await call('GET', `/api/agents/${AGENT}/sessions`, admin)).body.sessions as Record<string, unknown>[];
    expect(listed).toMatchObject({ id: SESSION, kind: 'other', title: 'Restore the tracker', bytes: bytes.length, startedAt: '2026-12-01T10:00:00.000Z' });
    expect((await piece(bytes, 5, count, true)).status).toBe(200);
  });

  test('a last piece before the others is refused and keeps nothing visible; the rest then lands it', async () => {
    const bytes = transcript(3000, null);
    const count = chunkCount(bytes.length);
    const early = await piece(bytes, count - 1, count, true);
    expect(early.status).toBe(409);
    expect(await rowOf()).toMatchObject({ size: 0, compact_at: null });
    expect((await piece(bytes, 0, count - 1)).status).toBe(200);
    expect((await piece(bytes, count - 1, count, true)).status).toBe(200);
    expect((await raw()).equals(bytes)).toBe(true);
    expect(await rowOf()).toMatchObject({ compact_at: null });
  });

  test('overwrite replaces a session Metro holds as other, and drops what lay past its new end', async () => {
    await save(`${SESSION}.jsonl`, transcript(3000, null), { kind: 'other' });
    const bytes = transcript(400, 10);
    expect((await piece(bytes, 0, chunkCount(bytes.length), true)).status).toBe(200);
    expect((await raw()).equals(bytes)).toBe(true);
    const chunks = (await held.db.execute(sql`SELECT count(*) AS n FROM session_chunks`)) as unknown as { rows: { n: string }[] };
    expect(Number(chunks.rows[0]?.n)).toBe(chunkCount(bytes.length));
  });

  test('a deleted session and the agent or a chat session are left alone, and nothing is written', async () => {
    const chat = await startChat(MEMBER, 'private');
    await save(`${SESSION}.jsonl`, transcript(10, null), { kind: 'main' });
    await save(`${CHAT_SESSION}.jsonl`, transcript(10, null), { kind: 'chat', chat });
    const gone = 'd4d4d4d4-4444-4444-8444-444455556666';
    await save(`${gone}.jsonl`, transcript(10, null), { kind: 'other' });
    expect((await call('DELETE', `/api/agents/${AGENT}/sessions/${gone}`, admin)).status).toBe(200);
    const bytes = transcript(10, null);
    for (const session of [SESSION, CHAT_SESSION, gone]) {
      const res = await piece(bytes, 0, 1, true, session);
      expect(res.status).toBe(200);
      expect(typeof res.body.skipped).toBe('string');
    }
    expect(await rowOf(SESSION)).toMatchObject({ kind: 'main' });
    expect(await rowOf(gone)).toMatchObject({ size: 0 });
    expect((await call('GET', `/api/agents/${AGENT}/sessions/${gone}/raw`, admin)).status).toBe(404);
  });

  test('only an admin imports, into an agent of its own organization, with whole chunks and a JSON lines file', async () => {
    const bytes = transcript(10, null);
    const body = { chunks: chunksIn(bytes, 0, 1), size: bytes.length };
    expect((await call('POST', importPath(), member, body)).status).toBe(403);
    const other = await fetch(`${base}${importPath()}`, { method: 'POST', headers: { authorization: await bearer({ sub: ADMIN, org_id: 'org_01OTHER', role: 'admin' }) }, body: JSON.stringify(body) });
    expect(other.status).toBe(404);
    expect((await call('POST', importPath(), admin, { chunks: chunksIn(bytes, 0, 1) })).status).toBe(400);
    expect((await call('POST', importPath(), admin, { chunks: [{ seq: 0, data: Buffer.from('not json\n').toString('base64') }], size: 9 })).status).toBe(400);
    expect((await call('POST', importPath(), admin, { chunks: [], size: 512 * 1024 * 1024 + 1 })).status).toBe(400);
    expect((await call('GET', importPath(), admin)).status).toBe(405);
    expect(await rowOf()).toBeUndefined();
  });
});

describe("a chat's worker steps from Metro", () => {
  const steps = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done here.' }] } })}\n`;
  const workerOf = (chat: string, who: Who, worker = WORKER): Promise<{ status: number; body: Record<string, unknown> }> => call('GET', `/api/chats/${chat}/workers/${worker}`, who);

  test("whoever may read the chat reads its worker's parts; nobody else, and nothing before the chat has a session", async () => {
    const chat = await startChat(MEMBER, 'private');
    expect((await workerOf(chat, member)).status).toBe(404);
    await save(`${CHAT_SESSION}.jsonl`, transcript(10, null), { kind: 'chat', chat });
    await save(`${CHAT_SESSION}/subagents/agent-${WORKER}.jsonl`, Buffer.from(steps));
    expect((await workerOf(chat, member)).status).toBe(404);
    await held.db.execute(sql`UPDATE chats SET session = ${CHAT_SESSION} WHERE id = ${chat}`);
    expect((await workerOf(chat, member)).body).toEqual({ parts: [{ type: 'text', text: 'Done here.' }] });
    expect((await workerOf(chat, admin)).status).toBe(200);
    expect((await workerOf(chat, outsider)).status).toBe(404);
    expect((await workerOf(chat, member, 'other1')).status).toBe(404);
    expect((await workerOf(chat, member, 'a.b')).status).toBe(404);
    expect((await workerOf('chat0000000', member)).status).toBe(404);
  });

  test('a chat pointing at a session that is not its own reads nothing', async () => {
    const chat = await startChat(MEMBER, 'organization');
    await save(`${SESSION}.jsonl`, transcript(10, null), { kind: 'main' });
    await save(`${SESSION}/subagents/agent-${WORKER}.jsonl`, Buffer.from(steps));
    await held.db.execute(sql`UPDATE chats SET session = ${SESSION} WHERE id = ${chat}`);
    expect((await workerOf(chat, outsider)).status).toBe(404);
  });
});
