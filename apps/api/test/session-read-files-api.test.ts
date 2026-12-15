import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { handleAgentSessionsRequest, sessionSavers, type AgentSessionsDeps } from '../src/sessions/agent-api.ts';
import { READ_BYTES_MAX, READ_FILES_MAX } from '../src/sessions/files.ts';
import { TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, testDb, type TestDb } from './pglite-db.ts';

const AGENT = 'agent000001';
const OTHER_AGENT = 'agent000002';
const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const START = Date.parse('2026-12-15T20:00:00.000Z');

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let ours: SignedAgent;
let theirs: SignedAgent;

type Answer = { path: string; missing?: true; unreadable?: true; size?: number; deleted?: boolean; chunks?: { seq: number; data: string }[] }[];

const call = async (agent: SignedAgent, path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
  const res = await agentCall({ base, host } as never, agent, path, body, START);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const read = async (files: { path: string; from?: number }[], agent = ours): Promise<Answer> => {
  const res = await call(agent, '/api/agents/sessions/read-files', { files });
  expect(res.status).toBe(200);
  return res.body.files as Answer;
};

async function hold(path: string, bytes: Buffer, kind?: string): Promise<void> {
  const chunks = Array.from({ length: chunkCount(bytes.length) }, (_, seq) => ({ seq, data: bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK).toString('base64') }));
  for (let i = 0; i < chunks.length || i === 0; i += 16) {
    const res = await call(ours, '/api/agents/sessions/save', { files: [{ path, size: bytes.length, ...(kind === undefined ? {} : { kind }), chunks: chunks.slice(i, i + 16) }] });
    expect((res.body.files as { refused?: string }[])[0]?.refused).toBeUndefined();
  }
}

const bytesOf = (file: Answer[number] | undefined): Buffer => Buffer.concat((file?.chunks ?? []).map((c) => Buffer.from(c.data, 'base64')));

beforeAll(async () => {
  held = await testDb();
  const signed = { identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => START), auth: new AgentAuth('', () => START) };
  const seal = randomBytes(32);
  const sessions: AgentSessionsDeps = { db: () => held.db, seal: () => seal, now: () => START, saves: sessionSavers('*'), ...signed };
  server = createServer((req, res) => {
    if (!handleAgentSessionsRequest(req, res, sessions)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => {
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  base = `http://${host}`;
  sessions.auth = new AgentAuth(host, () => START);
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, ${TEST_OWNER.toLowerCase()}, 'now', 'now')`);
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  theirs = await enrolled(held.db, OTHER_AGENT, TEST_OWNER);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

describe('reading many session files in one request', () => {
  test('many small files come whole in one answer, in the order asked, byte for byte', async () => {
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `${S}/tool-results/r${String(i)}.txt`, bytes: randomBytes(1000 + i) }));
    await hold(`${S}.jsonl`, randomBytes(10), 'main');
    for (const file of files) await hold(file.path, file.bytes);
    const answer = await read(files.map((file) => ({ path: file.path })));
    expect(answer.map((file) => file.path)).toEqual(files.map((file) => file.path));
    answer.forEach((file, i) => {
      expect(bytesOf(file).equals(files[i]?.bytes ?? Buffer.alloc(0))).toBe(true);
    });
  });

  test('an answer stops at its byte budget and cuts only its last file; asking again from there gives the rest', async () => {
    const big = randomBytes(READ_BYTES_MAX + 3 * CHUNK + 5);
    const small = randomBytes(300);
    await hold(`${S}.jsonl`, big, 'main');
    await hold(`${S}/tool-results/after.txt`, small);
    const first = await read([{ path: `${S}.jsonl` }, { path: `${S}/tool-results/after.txt` }]);
    expect(first.map((file) => file.path)).toEqual([`${S}.jsonl`]);
    expect(bytesOf(first[0]).length).toBe(READ_BYTES_MAX);
    const next = (first[0]?.chunks?.at(-1)?.seq ?? 0) + 1;
    const second = await read([{ path: `${S}.jsonl`, from: next }, { path: `${S}/tool-results/after.txt` }]);
    expect(Buffer.concat([bytesOf(first[0]), bytesOf(second[0])]).equals(big)).toBe(true);
    expect(bytesOf(second[1]).equals(small)).toBe(true);
  });

  test('a file the agent does not have is named missing, a deleted one deleted, and neither stops the others', async () => {
    const kept = randomBytes(64);
    await hold(`${S}.jsonl`, kept, 'main');
    await call(theirs, '/api/agents/sessions/save', { files: [{ path: `${S}/tool-results/theirs.txt`, size: 3, chunks: [{ seq: 0, data: Buffer.from('abc').toString('base64') }] }] });
    await hold(`${S}/tool-results/gone.txt`, randomBytes(5));
    await held.db.execute(sql`UPDATE agent_sessions SET size = 0, deleted_at = 1 WHERE path = ${`${S}/tool-results/gone.txt`} AND agent = ${AGENT}`);
    const answer = await read([{ path: `${S}/tool-results/theirs.txt` }, { path: `${S}/tool-results/gone.txt` }, { path: `${S}.jsonl` }]);
    expect(answer[0]).toEqual({ path: `${S}/tool-results/theirs.txt`, missing: true });
    expect(answer[1]).toEqual({ path: `${S}/tool-results/gone.txt`, size: 0, deleted: true, chunks: [] });
    expect(bytesOf(answer[2]).equals(kept)).toBe(true);
  });

  test('a later file the budget has no room left for is not listed with no chunk, so the box asks for it again', async () => {
    const first = randomBytes(READ_BYTES_MAX - 100);
    const second = randomBytes(1000);
    await hold(`${S}.jsonl`, randomBytes(10), 'main');
    await hold(`${S}/tool-results/a.txt`, first);
    await hold(`${S}/tool-results/b.txt`, second);
    const answer = await read([{ path: `${S}/tool-results/a.txt` }, { path: `${S}/tool-results/b.txt` }]);
    expect(answer.map((file) => file.path)).toEqual([`${S}/tool-results/a.txt`]);
    expect(bytesOf(answer[0]).equals(first)).toBe(true);
    expect(bytesOf((await read([{ path: `${S}/tool-results/b.txt` }]))[0]).equals(second)).toBe(true);
  });

  test('a chunk that will not open leaves out only its file, named unreadable, and the others still come', async () => {
    const good = randomBytes(64);
    await hold(`${S}.jsonl`, randomBytes(10), 'main');
    await hold(`${S}/tool-results/bad.txt`, randomBytes(64));
    await hold(`${S}/tool-results/good.txt`, good);
    await held.db.execute(sql`UPDATE session_chunks SET body = 'v1.broken' WHERE session = (SELECT id FROM agent_sessions WHERE path = ${`${S}/tool-results/bad.txt`})`);
    const answer = await read([{ path: `${S}/tool-results/bad.txt` }, { path: `${S}/tool-results/good.txt` }]);
    expect(answer[0]).toEqual({ path: `${S}/tool-results/bad.txt`, unreadable: true });
    expect(bytesOf(answer[1]).equals(good)).toBe(true);
  });

  test('a request that is not a list of 1 to 256 session files, or asks one twice, is refused whole', async () => {
    const one = { path: `${S}.jsonl` };
    const refused = async (body: unknown): Promise<number> => (await call(ours, '/api/agents/sessions/read-files', body)).status;
    expect(await refused({ files: [] })).toBe(400);
    expect(await refused({ files: Array.from({ length: READ_FILES_MAX + 1 }, (_, i) => ({ path: `${S}/tool-results/x${String(i)}` })) })).toBe(400);
    expect(await refused({ files: [{ path: '../etc/passwd' }] })).toBe(400);
    expect(await refused({ files: [{ path: one.path, from: -1 }] })).toBe(400);
    expect(await refused({ files: [one, one] })).toBe(400);
    expect(await refused({ path: one.path })).toBe(400);
  });

  test('the one-file read an older box uses still answers as before', async () => {
    const bytes = randomBytes(2 * CHUNK + 1);
    await hold(`${S}.jsonl`, bytes, 'main');
    const res = await call(ours, '/api/agents/sessions/read', { path: `${S}.jsonl`, from: 1 });
    expect(res.body.size).toBe(bytes.length);
    expect((res.body.chunks as { seq: number }[]).map((c) => c.seq)).toEqual([1, 2]);
  });
});
