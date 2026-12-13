import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import type { Database } from '@metro-labs/connectors/db/database';
import { agentSessions, sessionChunks, type SessionKind } from '@metro-labs/connectors/db/session-schema';
import { sealChunk, sealTitle } from '@metro-labs/connectors/session-seal';
import { enrollAgent, MASTER, OWNER, PGLITE_START_MS, rpc, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { addRemoteAgent, type RpcAnswer } from './memory-fixture.ts';
import { addOrganizations } from './skills-fixture.ts';

const BOX = 'agent000001';
const OTHER = 'agent000002';
const REMOTE = 'remote00001';
const ROUTINE = { 'box.metro/writer': 'routine' };
const DAY = Date.parse('2026-12-12T00:00:00.000Z');
const S1 = 'a1a1a1a1-1111-4111-8111-111111111111';
const S2 = 'b2b2b2b2-2222-4222-8222-222222222222';
const S3 = 'c3c3c3c3-3333-4333-8333-333333333333';

let held: TestDb;
let app: TestApp;
let box: TestAgent;
let other: TestAgent;
let key = '';
let rows = 0;

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

const iso = (minute: number): string => new Date(DAY + minute * 60_000).toISOString();

const said = (role: 'user' | 'assistant', minute: number, content: unknown): Record<string, unknown> => ({ type: role, uuid: `u${String(minute)}`, timestamp: iso(minute), message: { role, content } });

interface Seed {
  agent?: string;
  session: string;
  kind?: SessionKind;
  chat?: string | null;
  lines: Record<string, unknown>[];
  lastAt?: number | null;
  updatedAt?: number;
  title?: string;
  deleted?: boolean;
  missing?: number;
  parent?: { id: string; path: string };
}

async function seed(db: Database, s: Seed): Promise<string> {
  rows += 1;
  const id = `row${String(rows).padStart(8, '0')}`;
  const agent = s.agent ?? BOX;
  const bytes = Buffer.from(s.lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  const path = s.parent?.path ?? `${s.session}.jsonl`;
  await db.insert(agentSessions).values({
    id,
    owner: OWNER,
    agent,
    session: s.session,
    kind: s.kind ?? 'main',
    chat: s.chat ?? null,
    parent: s.parent?.id ?? null,
    path,
    size: s.deleted === true ? 0 : bytes.length,
    title: s.title === undefined ? null : sealTitle(MASTER, agent, id, s.title),
    lastAt: s.lastAt === undefined ? DAY + 60 * 60_000 : s.lastAt,
    createdAt: DAY,
    updatedAt: s.updatedAt ?? DAY,
    deletedAt: s.deleted === true ? DAY : null,
  });
  if (s.deleted === true) return id;
  for (let seq = 0; seq < chunkCount(bytes.length); seq += 1) {
    if (seq === s.missing) continue;
    const data = bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK);
    await db.insert(sessionChunks).values({ session: id, seq, start: seq * CHUNK, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), body: sealChunk(MASTER, agent, id, seq, data), at: DAY });
  }
  return id;
}

async function sessions(token: string, args: Record<string, unknown>, meta: Record<string, unknown> | null = ROUTINE): Promise<RpcAnswer> {
  const res = await rpc(app, token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'sessions', arguments: args, ...(meta === null ? {} : { _meta: meta }) } });
  return (await res.json()) as RpcAnswer;
}

const structured = (answer: RpcAnswer): Record<string, unknown> => (answer.result?.structuredContent as Record<string, unknown> | undefined) ?? {};

const textOf = (answer: RpcAnswer): string => (answer.result?.content ?? []).map((block) => block.text ?? '').join('');

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  other = await enrollAgent(held.db, OTHER);
  ({ key } = await addRemoteAgent(held.db, REMOTE));
  app = await startApp(held.db, noFetch, { now: () => DAY });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('who may read sessions', () => {
  test("only a server's own token, and only for a call its daemon marked as the memory routine's", async () => {
    expect(textOf(await sessions(box.token, { action: 'list', since: iso(0) }, null))).toBe('Error: only the daily memory routine reads sessions.');
    expect(textOf(await sessions(box.token, { action: 'list', since: iso(0) }, { 'box.metro/writer': 'agent' }))).toBe('Error: only the daily memory routine reads sessions.');
    const byKey = await sessions(key, { action: 'list', since: iso(0) });
    expect(byKey.result).toBeUndefined();
    expect(byKey.error?.message).toStartWith('Unknown tool: sessions.');
    expect((await sessions(box.token, { action: 'list', since: iso(0) })).result?.isError).toBeUndefined();
  });

  test('no list of tools names it, so no daemon forwards it to the agent', async () => {
    const res = await rpc(app, box.token, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const listed = ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
    expect(listed).toContain('memory');
    expect(listed).not.toContain('sessions');
  });

  test('refuses what is not a list or a read of a session id, before touching the database', async () => {
    for (const [args, error] of [
      [{}, 'Error: action must be list or read.'],
      [{ action: 'delete' }, 'Error: action must be list or read.'],
      [{ action: 'list' }, 'Error: since must be a time like 2026-12-12T03:00:00Z.'],
      [{ action: 'list', since: 'yesterday' }, 'Error: since must be a time like 2026-12-12T03:00:00Z.'],
      [{ action: 'read', session: '../../etc/passwd' }, 'Error: session must be a session id that list answered.'],
      [{ action: 'read', session: S1, before: -1 }, 'Error: before must be the number a read answered.'],
      [{ action: 'read', session: S1, before: '10' }, 'Error: before must be the number a read answered.'],
      [{ action: 'read', session: S1, before: 1.5 }, 'Error: before must be the number a read answered.'],
    ] as const) {
      const answer = await sessions(box.token, args);
      expect(answer.result?.isError).toBe(true);
      expect(textOf(answer)).toBe(error);
    }
  });
});

describe('list', () => {
  test("answers this agent's sessions active since then, most recent first, chats included, never a worker, a deleted or another agent's", async () => {
    const lines = [said('user', 1, 'hello')];
    await seed(held.db, { session: S1, kind: 'main', lines, lastAt: DAY + 120 * 60_000, title: 'Plan "the" week' });
    await seed(held.db, { session: S2, kind: 'chat', chat: 'chat0000001', lines, lastAt: null, updatedAt: DAY + 30 * 60_000 });
    const parent = await seed(held.db, { session: S3, kind: 'other', lines, lastAt: DAY - 60 * 60_000 });
    await seed(held.db, { session: S3, kind: 'worker', lines, parent: { id: parent, path: `${S3}/subagents/agent-a1.jsonl` } });
    await seed(held.db, { session: 'd4d4d4d4-4444-4444-8444-444444444444', lines, deleted: true });
    await seed(held.db, { agent: OTHER, session: 'e5e5e5e5-5555-4555-8555-555555555555', lines });
    const answer = await sessions(box.token, { action: 'list', since: iso(0) });
    const listed = structured(answer).sessions as Record<string, unknown>[];
    expect(listed.map((s) => [s.session, s.kind])).toEqual([[S1, 'main'], [S2, 'chat']]);
    expect(listed[0]).toEqual({ session: S1, kind: 'main', title: 'Plan "the" week', lastAt: iso(120), startedAt: 'unknown', bytes: expect.any(Number) });
    expect(listed[1]?.title).toBeNull();
    expect(textOf(answer)).toContain(`- ${S1} (main): "Plan \\"the\\" week", last active ${iso(120)}`);
    expect(textOf(answer)).toStartWith(`2 sessions active since ${iso(0)}, most recent first.`);
    expect(textOf(await sessions(box.token, { action: 'list', since: iso(600) }))).toBe(`No session was active since ${iso(600)}.`);
    expect((structured(await sessions(other.token, { action: 'list', since: iso(0) })).sessions as unknown[]).length).toBe(1);
  });
});

describe('read', () => {
  test('answers the newest messages oldest first, tool calls and results shortened, thinking left out, then the older ones with before', async () => {
    const lines = [
      said('user', 0, 'First question'),
      ...Array.from({ length: 118 }, (_, i) => said(i % 2 === 0 ? 'user' : 'assistant', i + 1, `message ${String(i + 1)}`)),
      said('assistant', 200, [{ type: 'thinking', thinking: 'secret plan' }, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'x'.repeat(1000) } }]),
      said('user', 201, [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'y'.repeat(2000) }]),
      said('assistant', 202, [{ type: 'thinking', thinking: 'only a thought' }]),
    ];
    await seed(held.db, { session: S1, lines });
    const first = await sessions(box.token, { action: 'read', session: S1 });
    const text = textOf(first);
    expect(text).toStartWith(`Session ${S1}, oldest first:\n\n`);
    expect(text).not.toContain('secret plan');
    expect(text).not.toContain('only a thought');
    expect(text).toContain(`[${iso(200)}] assistant: [tool Bash] {\n "command": "${'x'.repeat(285)}\n… (`);
    expect(text).toContain(`[${iso(201)}] tool: [tool result] ${'y'.repeat(600)}\n… (1400 more characters)`);
    expect(text.indexOf('message 70')).toBeLessThan(text.indexOf('message 118'));
    const before = structured(first).before;
    expect(typeof before).toBe('number');
    expect(text).toEndWith(`Older messages: read again with "before": ${String(before)}.`);
    const second = textOf(await sessions(box.token, { action: 'read', session: S1, before }));
    const third = await sessions(box.token, { action: 'read', session: S1, before: structured(await sessions(box.token, { action: 'read', session: S1, before })).before });
    expect(second).not.toContain('message 118');
    expect(textOf(third)).toContain(`[${iso(0)}] user: First question`);
    expect(textOf(third)).toEndWith('This is the start of the session.');
    expect(structured(third).before).toBeNull();
  });

  test('cuts each message at 4,000 characters and a page at 50,000, never less than one message', async () => {
    await seed(held.db, { session: S1, lines: Array.from({ length: 40 }, (_, i) => said('user', i, `${String(i)} ${'z'.repeat(10_000)}`)) });
    const answer = await sessions(box.token, { action: 'read', session: S1 });
    const text = textOf(answer);
    expect(text.length).toBeLessThan(55_000);
    expect(text).toContain('user: 39 zzz');
    expect(text).not.toContain('user: 0 zzz');
    expect(text.match(/more characters\)/g)?.length).toBeGreaterThan(5);
    expect(structured(answer).before).toBeGreaterThan(0);
  });

  test("answers an error, never misplaced bytes, while a session's chunks are not all in Metro", async () => {
    await seed(held.db, { session: S1, lines: Array.from({ length: 30 }, (_, i) => said('user', i, 'w'.repeat(20_000))), missing: 2 });
    const answer = await sessions(box.token, { action: 'read', session: S1 });
    expect(answer.result?.isError).toBe(true);
    expect(textOf(answer)).toBe('Error: this part of the session is still being saved to Metro. Read the other sessions first, then try it again.');
  });

  test("refuses a deleted session, a worker's path and another agent's session alike", async () => {
    const lines = [said('user', 1, 'hello')];
    await seed(held.db, { session: S1, lines, deleted: true });
    await seed(held.db, { agent: OTHER, session: S2, lines });
    for (const session of [S1, S2, S3]) expect(textOf(await sessions(box.token, { action: 'read', session }))).toBe(`Error: this agent has no session ${session} in Metro.`);
    expect(textOf(await sessions(other.token, { action: 'read', session: S2 }))).toContain('hello');
  });
});
