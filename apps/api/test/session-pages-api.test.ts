import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { entryOf, parseLines } from '@metro-labs/core/transcript';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { handleAgentSessionsRequest, sessionSavers, type AgentSessionsDeps } from '../src/sessions/agent-api.ts';
import { handleSessionPagesRequest } from '../src/sessions/page-api.ts';
import { fillSessionTimes } from '../src/sessions/times.ts';
import { bearer, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ADMIN = 'user_01ADMIN';
const MEMBER = 'user_01MEMBER';
const OUTSIDER = 'user_01OUTSIDER';
const AGENT = 'agent000001';
const MAIN = 'b1f0c2d4-1111-4222-8333-444455556666';
const CHAT_SESSION = 'c2c2c2c2-2222-4222-8333-444455556666';
const WORKER = 'a1b2c3';
const T0 = Date.parse('2026-12-01T10:00:00.000Z');

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let agent: SignedAgent;
const sealKey = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });

const at = (i: number): string => new Date(T0 + i * 1000).toISOString();

function transcript(lines: number): string {
  const out: string[] = [JSON.stringify({ type: 'user', timestamp: at(0), uuid: 'u0', message: { content: 'Fix the tracker' } })];
  for (let i = 1; i < lines; i += 1) {
    if (i === 5) out.push(JSON.stringify({ type: 'assistant', timestamp: at(i), uuid: `u${String(i)}`, message: { content: [{ type: 'tool_use', id: 'toolu_early', name: 'Bash', input: { command: 'ls' } }] } }));
    else if (i === 6) out.push(JSON.stringify({ type: 'user', timestamp: at(i), uuid: `u${String(i)}`, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_early', content: 'a.txt' }] } }));
    else if (i % 7 === 0) out.push(JSON.stringify({ type: 'system', subtype: 'note', timestamp: at(i) }));
    else out.push(JSON.stringify({ type: i % 2 === 0 ? 'user' : 'assistant', timestamp: at(i), uuid: `u${String(i)}`, message: { content: [{ type: 'text', text: `line ${String(i)} ${randomBytes(60).toString('hex')}` }] } }));
  }
  return `${out.join('\n')}\n`;
}

async function save(path: string, bytes: Buffer, extra: Record<string, unknown> = {}): Promise<void> {
  const count = chunkCount(bytes.length);
  for (let from = 0; from < count; from += 16) {
    const chunks = Array.from({ length: Math.min(16, count - from) }, (_, i) => ({ seq: from + i, data: bytes.subarray((from + i) * CHUNK, (from + i + 1) * CHUNK).toString('base64') }));
    const res = await agentCall({ base, host } as never, agent, '/api/agents/sessions/save', { files: [{ path, size: bytes.length, chunks, ...extra }] }, Date.now());
    expect(res.status).toBe(200);
  }
}

async function get(path: string, who: { sub: string; role: 'admin' | 'member' }, org = TEST_OWNER): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, { headers: { authorization: await bearer({ sub: who.sub, org_id: org, role: who.role }) } });
  return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json()) as Record<string, unknown>) : { text: await res.text() } };
}

const admin = { sub: ADMIN, role: 'admin' as const };
const member = { sub: MEMBER, role: 'member' as const };
const outsider = { sub: OUTSIDER, role: 'member' as const };
const sessionsOf = `/api/agents/${AGENT}/sessions`;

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
  const pages = { keys, db: () => held.db, seal: () => sealKey, now: () => Date.now(), saves: sessionSavers('*') };
  server = createServer((req, res) => {
    if (!handleAgentSessionsRequest(req, res, saving) && !handleSessionPagesRequest(req, res, pages) && !handleChatsApiRequest(req, res, chats)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve));
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  base = `http://${host}`;
  saving.auth = new AgentAuth(host, () => Date.now());
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, 'pages', 'now', 'now'), ('org_01OTHER', 'other', 'now', 'now')`);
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

describe('reading a saved transcript', () => {
  test('newest pages first, and all pages together are exactly what the whole file holds', async () => {
    const text = transcript(9000);
    const bytes = Buffer.from(text);
    expect(chunkCount(bytes.length)).toBeGreaterThan(5);
    await save(`${MAIN}.jsonl`, bytes, { kind: 'main', title: 'Fix the tracker' });
    const pages: unknown[][] = [];
    let before: number | null = null;
    do {
      const query: string = before === null ? '' : `?before=${String(before)}`;
      const res = await get(`${sessionsOf}/${MAIN}/transcript${query}`, admin);
      expect(res.status).toBe(200);
      pages.unshift(res.body.entries as unknown[]);
      before = res.body.before as number | null;
    } while (before !== null && pages.length < 500);
    const whole = parseLines(text).map(entryOf).filter((e) => e !== null);
    expect(pages.flat()).toEqual(whole);
    expect(pages.at(-1)?.length).toBe(50);
  });

  test('the list names each session with its title and the times its lines carry, newest first', async () => {
    await save(`${MAIN}.jsonl`, Buffer.from(transcript(30)), { kind: 'main', title: 'Fix the tracker' });
    const older = 'd4d4d4d4-4444-4444-8444-444455556666';
    await save(`${older}.jsonl`, Buffer.from(`${JSON.stringify({ type: 'user', timestamp: '2026-11-01T08:00:00.000Z', message: { content: 'Old work' } })}\n`), { kind: 'other' });
    const res = await get(sessionsOf, admin);
    expect(res.body.saving).toBe(true);
    expect((res.body.sessions as Record<string, unknown>[]).map((s) => [s.id, s.title, s.startedAt, s.lastAt, s.kind])).toEqual([
      [MAIN, 'Fix the tracker', at(0), at(29), 'main'],
      [older, 'Untitled session', '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z', 'other'],
    ]);
  });

  test('a file saved before times were kept gets them from its own lines', async () => {
    await save(`${MAIN}.jsonl`, Buffer.from(transcript(20)), { kind: 'main' });
    await held.db.execute(sql`UPDATE agent_sessions SET started_at = NULL, last_at = NULL`);
    expect(await fillSessionTimes({ db: () => held.db, seal: () => sealKey })).toBe(1);
    const row = (await held.db.execute(sql`SELECT started_at, last_at FROM agent_sessions`)) as unknown as { rows: { started_at: number; last_at: number }[] };
    expect(row.rows[0]).toEqual({ started_at: T0, last_at: T0 + 19_000 });
    expect(await fillSessionTimes({ db: () => held.db, seal: () => sealKey })).toBe(0);
  });

  test('a tool call is found far back in the session and in a worker, and a worker shows its parts', async () => {
    await save(`${MAIN}.jsonl`, Buffer.from(transcript(4000)), { kind: 'main' });
    const workerLines = [
      JSON.stringify({ type: 'assistant', timestamp: at(1), message: { content: [{ type: 'tool_use', id: 'toolu_worker', name: 'Read', input: { file: 'a.txt' } }] } }),
      JSON.stringify({ type: 'user', timestamp: at(2), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_worker', content: 'hello', is_error: true }] } }),
    ].join('\n');
    await save(`${MAIN}/subagents/agent-${WORKER}.jsonl`, Buffer.from(`${workerLines}\n`));
    expect((await get(`${sessionsOf}/${MAIN}/tools/toolu_early`, admin)).body.call).toEqual({ name: 'Bash', input: '{\n "command": "ls"\n}', result: 'a.txt', isError: false, calledAt: at(5), answeredAt: at(6) });
    expect((await get(`${sessionsOf}/${MAIN}/tools/toolu_worker`, admin)).body.call).toMatchObject({ name: 'Read', result: 'hello', isError: true });
    expect((await get(`${sessionsOf}/${MAIN}/tools/toolu_none`, admin)).status).toBe(404);
    expect(Array.isArray((await get(`${sessionsOf}/${MAIN}/workers/${WORKER}`, admin)).body.parts)).toBe(true);
  });
});

describe('who reads what', () => {
  test("a member reads a chat's session only when they can read that chat, and never the agent's own sessions", async () => {
    const open = await startChat(OUTSIDER, 'organization');
    const closed = await startChat(OUTSIDER, 'private');
    await save(`${MAIN}.jsonl`, Buffer.from(transcript(10)), { kind: 'main' });
    await save(`${CHAT_SESSION}.jsonl`, Buffer.from(transcript(10)), { kind: 'chat', chat: open });
    const closedSession = 'e5e5e5e5-5555-4555-8555-444455556666';
    await save(`${closedSession}.jsonl`, Buffer.from(transcript(10)), { kind: 'chat', chat: closed });
    expect((await get(sessionsOf, member)).status).toBe(403);
    expect((await get(`${sessionsOf}/${MAIN}/transcript`, member)).status).toBe(404);
    expect((await get(`${sessionsOf}/${CHAT_SESSION}/transcript`, member)).status).toBe(200);
    expect((await get(`${sessionsOf}/${closedSession}/transcript`, member)).status).toBe(404);
    expect((await get(`${sessionsOf}/${closedSession}/transcript`, outsider)).status).toBe(200);
    expect((await get(`${sessionsOf}/${closedSession}/transcript`, admin)).status).toBe(200);
    expect(((await get(sessionsOf, admin)).body.sessions as unknown[]).length).toBe(1);
  });

  test('another organization sees no agent, and malformed names answer 404 or 400', async () => {
    await save(`${MAIN}.jsonl`, Buffer.from(transcript(10)), { kind: 'main' });
    expect((await get(sessionsOf, admin, 'org_01OTHER')).status).toBe(404);
    expect((await get(`${sessionsOf}/${MAIN}/transcript`, admin, 'org_01OTHER')).status).toBe(404);
    expect((await get(`/api/agents/${AGENT}/sessions/..%2F..%2Fetc/transcript`, admin)).status).toBe(404);
    expect((await get(`${sessionsOf}/${MAIN}/transcript?before=-1`, admin)).status).toBe(400);
    expect((await get(`${sessionsOf}/${MAIN}/tools/a%0Ab`, admin)).status).toBe(404);
    expect((await fetch(`${base}${sessionsOf}`)).status).toBe(401);
    expect((await fetch(`${base}${sessionsOf}`, { method: 'POST' })).status).toBe(405);
  });
});

describe('download and delete', () => {
  test('an admin downloads the exact bytes, and a file still being saved is refused, not cut', async () => {
    const bytes = Buffer.from(transcript(3000));
    await save(`${MAIN}.jsonl`, bytes, { kind: 'main' });
    const res = await fetch(`${base}${sessionsOf}/${MAIN}/raw`, { headers: { authorization: await bearer({ sub: ADMIN, org_id: TEST_OWNER, role: 'admin' }) } });
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
    expect((await get(`${sessionsOf}/${MAIN}/raw`, member)).status).toBe(403);
    await held.db.execute(sql`DELETE FROM session_chunks WHERE seq = 1`);
    expect((await get(`${sessionsOf}/${MAIN}/raw`, admin)).status).toBe(409);
  });

  test('only an admin deletes, and a deleted session reads as gone everywhere', async () => {
    await save(`${MAIN}.jsonl`, Buffer.from(transcript(10)), { kind: 'main' });
    await save(`${MAIN}/subagents/agent-${WORKER}.jsonl`, Buffer.from('{}\n'));
    const del = async (who: { sub: string; role: 'admin' | 'member' }) => (await fetch(`${base}${sessionsOf}/${MAIN}`, { method: 'DELETE', headers: { authorization: await bearer({ sub: who.sub, org_id: TEST_OWNER, role: who.role }) } })).status;
    expect(await del(member)).toBe(403);
    expect(await del(admin)).toBe(200);
    expect((await get(`${sessionsOf}/${MAIN}/transcript`, admin)).status).toBe(404);
    expect((await get(sessionsOf, admin)).body.sessions).toEqual([]);
    const rows = (await held.db.execute(sql`SELECT count(*) AS n FROM session_chunks`)) as unknown as { rows: { n: string }[] };
    expect(Number(rows.rows[0]?.n)).toBe(0);
  });
});
