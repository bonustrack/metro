import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { openSecret } from '@metro-labs/connectors/secrets';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { accountId } from '../src/db/account-ids.ts';
import { carryAgentSessions } from '../src/db/agent-sessions.ts';
import { handleAgentSessionsRequest, type AgentSessionsDeps } from '../src/sessions/agent-api.ts';
import { SESSION_CHUNK_BYTES as CHUNK_BYTES } from '@metro-labs/core/session-paths';
import { bearer, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const AGENT = 'agent000001';
const OTHER_AGENT = 'agent000002';
const SESSION = 'b1f0c2d4-1111-4222-8333-444455556666';
const MAIN = `${SESSION}.jsonl`;
const WORKER = `${SESSION}/subagents/agent-a1b2c3.jsonl`;
const START = Date.parse('2026-12-12T09:00:00.000Z');

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = START;
let ours: SignedAgent;
let theirs: SignedAgent;
let sealKey: Buffer | null = randomBytes(32);
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const call = async (agent: SignedAgent, path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
  const res = await agentCall({ base, host } as never, agent, path, body, now);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const chunk = (seq: number, data: Buffer) => ({ seq, data: data.toString('base64') });

const save = (agent: SignedAgent, files: unknown[]) => call(agent, '/api/agents/sessions/save', { files });

const hashes = async (agent: SignedAgent, body: Record<string, unknown>) => (await call(agent, '/api/agents/sessions/hashes', body)).body.files as Record<string, unknown>[];

async function readAll(agent: SignedAgent, path: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  for (let from = 0; ; ) {
    const res = await call(agent, '/api/agents/sessions/read', { path, from });
    const chunks = res.body.chunks as { seq: number; data: string }[];
    if (chunks.length === 0) return Buffer.concat(parts);
    parts.push(...chunks.map((c) => Buffer.from(c.data, 'base64')));
    from = (chunks.at(-1)?.seq ?? 0) + 1;
  }
}

async function startChat(): Promise<string> {
  const res = await fetch(`${base}/api/chats`, { method: 'POST', headers: { authorization: await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'admin' }), 'content-type': 'application/json' }, body: JSON.stringify({ agent: AGENT, text: 'Hello' }) });
  return ((await res.json()) as { chat: { id: string } }).chat.id;
}

async function rowsOf(query: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  const answer: unknown = await held.db.execute(query);
  return Array.isArray(answer) ? (answer as Record<string, unknown>[]) : (answer as { rows: Record<string, unknown>[] }).rows;
}

beforeAll(async () => {
  held = await testDb();
  const keys = await testKeys();
  const seal = () => sealKey;
  const chats: ChatsApiDeps = { keys, db: () => held.db, seal, signer: () => signer, now: () => now };
  const signed = { identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  const agentChats: AgentChatsDeps = { ...chats, ...signed };
  const sessions: AgentSessionsDeps = { db: () => held.db, seal, now: () => now, ...signed };
  ({ server, host, base } = await serve((req, res) => handleAgentSessionsRequest(req, res, sessions) || handleAgentChatsRequest(req, res, agentChats) || handleChatsApiRequest(req, res, chats)));
  const auth = new AgentAuth(host, () => now);
  agentChats.auth = auth;
  sessions.auth = auth;
}, PGLITE_START_MS);

beforeEach(async () => {
  now = START;
  sealKey = randomBytes(32);
  await held.reset();
  await held.client.exec('TRUNCATE chats CASCADE');
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, ${TEST_OWNER.toLowerCase()}, 'now', 'now')`);
  await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${ALICE}, 'Alice', 'alice@example.com', 'now')`);
  await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${ALICE}, 'admin', 0, 0)`);
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  theirs = await enrolled(held.db, OTHER_AGENT, TEST_OWNER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('saving session files', () => {
  test('a file is kept in sealed chunks, read back byte for byte, and its hashes match', async () => {
    const file = randomBytes(CHUNK_BYTES + 10);
    const res = await save(ours, [{ path: MAIN, kind: 'main', size: file.length, compactAt: 5, title: 'Fix the\u0000tracker', chunks: [chunk(0, file.subarray(0, CHUNK_BYTES)), chunk(1, file.subarray(CHUNK_BYTES))] }]);
    expect(res).toEqual({ status: 200, body: { files: [{ path: MAIN, size: file.length }] } });
    expect(await readAll(ours, MAIN)).toEqual(file);
    expect(await hashes(ours, { paths: [MAIN] })).toEqual([
      { path: MAIN, kind: 'main', chat: null, size: file.length, compactAt: 5, deleted: false, chunks: [[0, sha(file.subarray(0, CHUNK_BYTES))], [1, sha(file.subarray(CHUNK_BYTES))]] },
    ]);
    const stored = await rowsOf(sql`SELECT s.id, s.title, c.body FROM agent_sessions s JOIN session_chunks c ON c.session = s.id ORDER BY c.seq`);
    expect(stored.every((row) => String(row.body).startsWith('v1.'))).toBe(true);
    expect(stored.some((row) => String(row.body).includes(file.subarray(0, 32).toString('base64url')))).toBe(false);
    const title = openSecret(sealKey as Buffer, AGENT, `${String(stored[0]?.id)}/title`, String(stored[0]?.title), 'session');
    expect(title).toBe('Fix the tracker');
  });

  test('a chunk sent again unchanged is not rewritten, a changed one is, and a shorter file drops what lies past its end', async () => {
    const file = randomBytes(2 * CHUNK_BYTES + 3);
    await save(ours, [{ path: MAIN, size: file.length, chunks: [chunk(0, file.subarray(0, CHUNK_BYTES)), chunk(1, file.subarray(CHUNK_BYTES, 2 * CHUNK_BYTES)), chunk(2, file.subarray(2 * CHUNK_BYTES))] }]);
    now += 1_000;
    await save(ours, [{ path: MAIN, size: file.length, chunks: [chunk(0, file.subarray(0, CHUNK_BYTES))] }]);
    expect((await rowsOf(sql`SELECT at FROM session_chunks WHERE seq = 0`))[0]?.at).toBe(START);
    const shorter = Buffer.concat([file.subarray(0, CHUNK_BYTES - 1), Buffer.from('!')]);
    now += 1_000;
    await save(ours, [{ path: MAIN, size: shorter.length, chunks: [chunk(0, shorter)] }]);
    expect(await readAll(ours, MAIN)).toEqual(shorter);
    expect((await hashes(ours, { paths: [MAIN] }))[0]?.chunks).toEqual([[0, sha(shorter)]]);
  });

  test('a worker saved before its session gets a parent, which later becomes a chat session that its worker follows', async () => {
    const chat = await startChat();
    await save(ours, [{ path: WORKER, kind: 'main', size: 3, chunks: [chunk(0, Buffer.from('abc'))] }]);
    expect((await hashes(ours, { session: SESSION })).map((f) => [f.path, f.kind, f.chat, f.size])).toEqual([
      [MAIN, 'other', null, 0],
      [WORKER, 'worker', null, 3],
    ]);
    await save(ours, [{ path: MAIN, kind: 'chat', chat, size: 2, chunks: [chunk(0, Buffer.from('{}'))] }]);
    expect((await hashes(ours, { session: SESSION })).map((f) => [f.path, f.kind, f.chat])).toEqual([
      [MAIN, 'chat', chat],
      [WORKER, 'worker', chat],
    ]);
  });

  test('several files asked at once each get only their own chunks, in order, and a save into a long file keeps every chunk it did not send', async () => {
    const main = randomBytes(3 * CHUNK_BYTES);
    const worker = randomBytes(CHUNK_BYTES + 1);
    const part = (bytes: Buffer, seq: number) => chunk(seq, bytes.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES));
    await save(ours, [
      { path: MAIN, size: main.length, chunks: [part(main, 2), part(main, 0)] },
      { path: WORKER, size: worker.length, chunks: [part(worker, 1), part(worker, 0)] },
    ]);
    await save(ours, [{ path: MAIN, size: main.length, chunks: [part(main, 1)] }]);
    const hashesOf = (bytes: Buffer, count: number) => Array.from({ length: count }, (_, seq) => [seq, sha(bytes.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES))]);
    expect((await hashes(ours, { paths: [WORKER, MAIN] })).map((f) => [f.path, f.chunks]).sort()).toEqual([
      [MAIN, hashesOf(main, 3)],
      [WORKER, hashesOf(worker, 2)],
    ]);
    expect(await readAll(ours, MAIN)).toEqual(main);
  });

  test('one bad file is refused with its reason while the others in the request are kept', async () => {
    const files = [
      { path: '../etc/passwd', size: 1 },
      { path: `${SESSION}/../x.jsonl`, size: 1 },
      { path: `${SESSION} .jsonl`, size: 1 },
      { path: MAIN, size: 4, chunks: [chunk(0, Buffer.from('abc'))] },
      { path: MAIN, size: 3, chunks: [{ seq: 1, data: 'YWJj' }] },
      { path: MAIN, size: 3, chunks: [{ seq: 0, data: 'YW Jj' }] },
      { path: MAIN, size: 33 * 1024 * 1024 * 1024 },
      { path: MAIN, kind: 'chat', chat: 'not a chat id', size: 0 },
      { path: MAIN, kind: 'boss', size: 0 },
      { path: `${SESSION}/tool-results/out.txt`, size: 2, chunks: [chunk(0, Buffer.from('ok'))] },
    ];
    const res = await save(ours, files);
    const outcomes = res.body.files as Record<string, unknown>[];
    expect(res.status).toBe(200);
    expect(outcomes.slice(0, 9).every((o) => typeof o.refused === 'string' && o.size === undefined)).toBe(true);
    expect(outcomes[9]).toEqual({ path: `${SESSION}/tool-results/out.txt`, size: 2 });
    expect(await readAll(ours, `${SESSION}/tool-results/out.txt`)).toEqual(Buffer.from('ok'));
  });

  test('a request that is not a list of files, too long, unsigned, or not a POST is refused whole', async () => {
    expect((await call(ours, '/api/agents/sessions/save', { files: [] })).status).toBe(400);
    expect((await call(ours, '/api/agents/sessions/save', { files: Array.from({ length: 65 }, () => ({ path: MAIN, size: 0 })) })).status).toBe(400);
    expect((await fetch(`${base}/api/agents/sessions/save`, { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await fetch(`${base}/api/agents/sessions/save`)).status).toBe(405);
  });

  test('without the sealing key nothing is kept and the answer says why', async () => {
    sealKey = null;
    const res = await save(ours, [{ path: MAIN, size: 1, chunks: [chunk(0, Buffer.from('a'))] }]);
    expect(res.status).toBe(503);
    expect(String(res.body.error)).toContain('METRO_CONNECTORS_KEY');
    expect(await rowsOf(sql`SELECT id FROM agent_sessions`)).toEqual([]);
  });
});

describe('titles', () => {
  test('a long title is cut whole at 200 characters, emoji and line separators included', async () => {
    const long = `${'👩‍👩‍👧‍👦'.repeat(150)}\u2028${'a'.repeat(400)}`;
    await save(ours, [{ path: MAIN, kind: 'main', size: 0, title: long }]);
    const row = (await rowsOf(sql`SELECT id, title FROM agent_sessions`))[0];
    const title = String(openSecret(sealKey as Buffer, AGENT, `${String(row?.id)}/title`, String(row?.title), 'session'));
    expect(title).toBe(`${'👩‍👩‍👧‍👦'.repeat(150)} ${'a'.repeat(49)}`);
    expect(title.isWellFormed()).toBe(true);
    await save(ours, [{ path: MAIN, size: 0, title: 'a\u202Eb\u200Bc\uFEFFd\u0007e' }]);
    const row2 = (await rowsOf(sql`SELECT id, title FROM agent_sessions`))[0];
    expect(openSecret(sealKey as Buffer, AGENT, `${String(row2?.id)}/title`, String(row2?.title), 'session')).toBe('a b c d e');
  });
});

describe('no switch', () => {
  test('every agent keeps its session files and its ledger', async () => {
    for (const agent of [ours, theirs]) {
      expect((await save(agent, [{ path: MAIN, size: 1, chunks: [chunk(0, Buffer.from('a'))] }])).status).toBe(200);
      expect((await call(agent, '/api/agents/sessions/ledger', { ledger: { a: 1 } })).body).toEqual({ kept: true });
    }
    expect(await rowsOf(sql`SELECT agent FROM agent_sessions ORDER BY agent`)).toEqual([{ agent: AGENT }, { agent: OTHER_AGENT }]);
  });
});

describe("chats that are gone or not this agent's", () => {
  test("a session of a chat that no longer exists is marked deleted with its workers, and another agent's chat is refused", async () => {
    const gone = 'chatGONE001';
    const res = await save(ours, [
      { path: MAIN, kind: 'chat', chat: gone, size: 2, chunks: [chunk(0, Buffer.from('hi'))] },
      { path: WORKER, size: 2, chunks: [chunk(0, Buffer.from('yo'))] },
    ]);
    expect(res.body).toEqual({ files: [{ path: MAIN, deleted: true }, { path: WORKER, deleted: true }] });
    expect(await rowsOf(sql`SELECT path, size, deleted_at IS NOT NULL AS deleted FROM agent_sessions ORDER BY path`)).toEqual([
      { path: MAIN, size: 0, deleted: true },
      { path: WORKER, size: 0, deleted: true },
    ]);
    expect(await rowsOf(sql`SELECT session FROM session_chunks`)).toEqual([]);
    await held.db.execute(sql`INSERT INTO chats (id, owner, agent, created_by, title, created_at, updated_at) VALUES ('chatOTHER01', ${TEST_OWNER}, ${OTHER_AGENT}, ${ALICE}, 'v1.t', 1, 1)`);
    const other = 'd4d4d4d4-4444-4444-8444-444455556666';
    const refused = await save(ours, [{ path: `${other}.jsonl`, kind: 'chat', chat: 'chatOTHER01', size: 2, chunks: [chunk(0, Buffer.from('hi'))] }]);
    expect(refused.body).toEqual({ files: [{ path: `${other}.jsonl`, refused: 'no such chat for this agent' }] });
  });
});

describe('what an agent may see', () => {
  test("another agent never reads or lists this agent's files, and its own save of the same path is its own", async () => {
    await save(ours, [{ path: MAIN, size: 3, chunks: [chunk(0, Buffer.from('our'))] }]);
    expect((await call(theirs, '/api/agents/sessions/read', { path: MAIN })).status).toBe(404);
    expect(await hashes(theirs, { paths: [MAIN] })).toEqual([]);
    await save(theirs, [{ path: MAIN, size: 5, chunks: [chunk(0, Buffer.from('their'))] }]);
    expect(await readAll(ours, MAIN)).toEqual(Buffer.from('our'));
    expect(await readAll(theirs, MAIN)).toEqual(Buffer.from('their'));
  });

  test('a chunk sealed for one agent does not open for another', async () => {
    await save(ours, [{ path: MAIN, size: 3, chunks: [chunk(0, Buffer.from('our'))] }]);
    await save(theirs, [{ path: MAIN, size: 5, chunks: [chunk(0, Buffer.from('their'))] }]);
    await held.db.execute(sql`UPDATE session_chunks SET body = (SELECT c.body FROM session_chunks c JOIN agent_sessions s ON s.id = c.session WHERE s.agent = ${AGENT}) WHERE session = (SELECT id FROM agent_sessions WHERE agent = ${OTHER_AGENT})`);
    expect((await call(theirs, '/api/agents/sessions/read', { path: MAIN })).status).toBe(500);
  });
});

describe('deleting', () => {
  test("deleting a chat drops its sessions' bytes and leaves a mark the box obeys", async () => {
    const chat = await startChat();
    await save(ours, [
      { path: MAIN, kind: 'chat', chat, size: 2, chunks: [chunk(0, Buffer.from('hi'))] },
      { path: WORKER, size: 2, chunks: [chunk(0, Buffer.from('yo'))] },
    ]);
    const res = await fetch(`${base}/api/chats/${chat}`, { method: 'DELETE', headers: { authorization: await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'admin' }) } });
    expect(res.status).toBe(200);
    expect((await hashes(ours, { session: SESSION })).map((f) => [f.path, f.size, f.deleted, f.chunks])).toEqual([
      [MAIN, 0, true, []],
      [WORKER, 0, true, []],
    ]);
    expect((await save(ours, [{ path: MAIN, size: 2, chunks: [chunk(0, Buffer.from('hi'))] }])).body).toEqual({ files: [{ path: MAIN, deleted: true }] });
    expect((await call(ours, '/api/agents/sessions/read', { path: MAIN })).body).toEqual({ path: MAIN, size: 0, deleted: true, chunks: [] });
    expect(await rowsOf(sql`SELECT session FROM session_chunks`)).toEqual([]);
  });

  test('a move carries the main session to the new organization and drops chat sessions', async () => {
    const chat = await startChat();
    await save(ours, [
      { path: MAIN, kind: 'main', size: 1, chunks: [chunk(0, Buffer.from('m'))] },
      { path: 'c2c2c2c2-0000-4000-8000-000000000000.jsonl', kind: 'chat', chat, size: 1, chunks: [chunk(0, Buffer.from('c'))] },
    ]);
    await call(ours, '/api/agents/sessions/ledger', { ledger: { sessionId: SESSION } });
    await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ('org_01NEW', 'new', 'now', 'now')`);
    await held.db.transaction((tx) => carryAgentSessions(tx, AGENT, 'org_01NEW'));
    expect(await rowsOf(sql`SELECT path, owner FROM agent_sessions`)).toEqual([{ path: MAIN, owner: 'org_01NEW' }]);
    expect(await rowsOf(sql`SELECT owner FROM agent_ledgers`)).toEqual([{ owner: 'org_01NEW' }]);
  });
});

describe('the ledger and a chat session', () => {
  test('the ledger is kept sealed, read back as sent, and only by its agent', async () => {
    const ledger = { sessionId: SESSION, unanswered: [{ text: 'Are you there?', at: 1 }] };
    expect((await call(ours, '/api/agents/sessions/ledger', { ledger })).body).toEqual({ kept: true });
    expect((await call(ours, '/api/agents/sessions/ledger/read', {})).body).toEqual({ ledger, updatedAt: START });
    expect((await call(theirs, '/api/agents/sessions/ledger/read', {})).body).toEqual({ ledger: null, updatedAt: null });
    expect(JSON.stringify(await rowsOf(sql`SELECT ledger FROM agent_ledgers`))).not.toContain('Are you there');
    expect((await call(ours, '/api/agents/sessions/ledger', { ledger: [1] })).status).toBe(400);
    expect((await call(ours, '/api/agents/sessions/ledger', { ledger: { big: 'x'.repeat(600 * 1024) } })).status).toBe(413);
  });

  test("a chat names the session it resumes, set and read only by the chat's own agent", async () => {
    const chat = await startChat();
    expect((await call(ours, '/api/agents/chats/session/read', { chat })).body).toEqual({ session: null, sessions: {} });
    expect((await call(ours, '/api/agents/chats/session', { chat, session: SESSION })).body).toEqual({ session: SESSION });
    expect((await call(ours, '/api/agents/chats/session/read', { chat })).body).toEqual({ session: SESSION, sessions: { claude: { session: SESSION, from: null } } });
    expect((await call(theirs, '/api/agents/chats/session/read', { chat })).status).toBe(404);
    expect((await call(theirs, '/api/agents/chats/session', { chat, session: SESSION })).status).toBe(404);
    expect((await call(ours, '/api/agents/chats/session', { chat, session: '../x' })).status).toBe(400);
    expect((await call(ours, '/api/agents/chats/session', { chat, session: null })).body).toEqual({ session: null });
  });

  test('a Codex thread is kept as codex:<thread id>, and nothing else after the prefix', async () => {
    const chat = await startChat();
    const thread = 'codex:019b2c3e-1111-7222-8333-944455556666';
    expect((await call(ours, '/api/agents/chats/session', { chat, session: thread })).body).toEqual({ session: thread });
    expect((await call(ours, '/api/agents/chats/session/read', { chat })).body).toEqual({ session: thread, sessions: { codex: { session: thread, from: null } } });
    for (const bad of ['codex:', 'codex:../x', 'gemini:019b2c3e-1111', 'codex:codex:019b2c3e']) expect((await call(ours, '/api/agents/chats/session', { chat, session: bad })).status).toBe(400);
  });

  test('an agy conversation is kept as agy:<id>, and nothing else after the prefix', async () => {
    const chat = await startChat();
    expect((await call(ours, '/api/agents/chats/session', { chat, session: 'agy:2f1e0d9c-aaaa-bbbb' })).body).toEqual({ session: 'agy:2f1e0d9c-aaaa-bbbb' });
    expect((await call(ours, '/api/agents/chats/session/read', { chat })).body).toEqual({ session: 'agy:2f1e0d9c-aaaa-bbbb', sessions: { agy: { session: 'agy:2f1e0d9c-aaaa-bbbb', from: null } } });
    for (const bad of ['agy:', 'agy:../x', 'agy:agy:2f1e0d9c']) expect((await call(ours, '/api/agents/chats/session', { chat, session: bad })).status).toBe(400);
  });

  test("the chat's visible messages are read by its own agent only, before the message it names", async () => {
    const chat = await startChat();
    const page = await fetch(`${base}/api/chats/${chat}`, { headers: { authorization: await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'admin' }) } });
    const message = ((await page.json()) as { messages: { id: string }[] }).messages[0]?.id ?? '';
    const reply = { parts: [{ type: 'text', text: 'Hi there' }, { type: 'tool', id: 't1', name: 'WebSearch', input: '{}', result: 'found', ok: true }, { type: 'text', text: 'thinking', note: true }], state: 'done', error: null };
    expect((await call(ours, '/api/agents/chats/reply', { chat, message, reply })).status).toBe(200);
    expect((await call(ours, '/api/agents/chats/history', { chat })).body).toEqual({
      history: [
        { role: 'person', name: 'Alice', text: 'Hello', tools: [], calls: [] },
        { role: 'agent', name: null, text: 'Hi there', tools: ['WebSearch'], calls: [{ name: 'WebSearch', input: '{}', result: 'found' }] },
      ],
      older: 0,
    });
    expect((await call(ours, '/api/agents/chats/history', { chat, before: message })).body).toEqual({ history: [], older: 0 });
    expect((await call(theirs, '/api/agents/chats/history', { chat })).status).toBe(404);
  });
});
