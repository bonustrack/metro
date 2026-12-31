import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { recordModelCalls } from '@metro-labs/connectors/db/model-calls';
import { mergeChatMessages } from '@metro-labs/core/chat-read';
import { newId } from '@metro-labs/core/ids';
import { handleAgentChatsRequest, type AgentChatsDeps } from '../src/chats/agent-api.ts';
import { handleChatsApiRequest, type ChatsApiDeps } from '../src/chats/api.ts';
import { chatKeysOf, sealBody } from '../src/chats/model.ts';
import { accountId } from '../src/db/account-ids.ts';
import { appendMessage, replaceReply } from '../src/db/chats.ts';
import { openAgents } from './everyone-fixture.ts';
import { bearer, request, serve, testKeys, TEST_OWNER } from './identity-helper.ts';
import { agentCall, enrolled, type SignedAgent } from './org-models-fixture.ts';
import { PGLITE_START_MS, testDb, type TestDb } from './pglite-db.ts';

const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const AGENT = 'agent000001';
const WORDS = ['plan', 'the', 'quarter', 'budget', 'ship', 'review', 'notes', 'draft', 'call', 'Lisa', 'numbers', 'and', 'then', 'why', 'fix', 'test'];
const STATUSES = ['Todo', 'In progress', 'Done'];
const SEQUENCE_MS = 240_000;

type Body = Record<string, unknown>;

interface Msg {
  id: string;
  seq: number;
  role: string;
  replyTo: string | null;
  answeredBy: string | null;
  aside?: true;
}

interface Held {
  messages: Msg[];
  rest: Body;
  rev: string | null;
  base: string | null;
}

interface Stats {
  same: number;
  partial: number;
  full: number;
}

interface Run {
  chat: string;
  page: Held;
  truth: Body;
  random: () => number;
  members: boolean;
  bigs: string[];
  label: string;
  events: string;
}

let held: TestDb;
let server: Server;
let base = '';
let host = '';
let now = Date.parse('2026-12-20T09:00:00.000Z');
const seal = randomBytes(32);
let ours: SignedAgent;
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'chat-key', privateKey: pair.privateKey };
const keys = chatKeysOf(seal, signer);
const stats: Stats = { same: 0, partial: 0, full: 0 };

beforeAll(async () => {
  held = await testDb();
  const jwks = await testKeys();
  const chats: ChatsApiDeps = { keys: jwks, db: () => held.db, seal: () => seal, signer: () => signer, now: () => now };
  const agents: AgentChatsDeps = { ...chats, identities: agentKeyStore(() => held.db), nonces: agentNonceStore(() => held.db, () => now), auth: new AgentAuth('', () => now) };
  ({ server, host, base } = await serve((req, res) => handleAgentChatsRequest(req, res, agents) || handleChatsApiRequest(req, res, chats)));
  agents.auth = new AgentAuth(host, () => now);
  await held.reset();
  await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${TEST_OWNER}, ${TEST_OWNER.toLowerCase()}, 'now', 'now')`);
  for (const [user, name] of [[ALICE, 'Alice'], [BOB, 'Bob']]) {
    await held.db.execute(sql`INSERT INTO users (id, name, email, updated_at) VALUES (${user}, ${name}, ${name.toLowerCase() + '@example.com'}, 'now')`);
    await held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES (${accountId('om')}, ${TEST_OWNER}, ${user}, 'member', 0, 0)`);
  }
  ours = await enrolled(held.db, AGENT, TEST_OWNER);
  await openAgents(held.db);
}, PGLITE_START_MS);

afterAll(async () => {
  server.close();
  await held.close();
});

async function api(method: string, path: string, body?: unknown, who = ALICE): Promise<{ status: number; body: Body; text: string }> {
  const res = await request(base + path, method, await bearer({ sub: who, org_id: TEST_OWNER, role: 'member' }), body);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text) as Body, text };
}

const agent = (path: string, body: unknown): Promise<Response> => agentCall({ base, host } as never, ours, path, body, now);

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
const words = (random: () => number, count: number): string => Array.from({ length: count }, () => pick(random, WORDS)).join(' ');
const replyBody = (random: () => number, size = 1 + Math.floor(random() * 80)): Body => ({ parts: [{ type: 'text', text: words(random, size) }], state: 'done', error: null });
const msgs = (page: Body): Msg[] => page.messages as Msg[];
const restOf = (page: Body): Body => ({ chat: page.chat, people: page.people, spend: page.spend, models: page.models, replyModels: page.replyModels });
const chatPath = (chat: string, query: string): string => '/api/chats/' + chat + query;

async function start(random: () => number, label: string, events = '?events=1'): Promise<Run> {
  const created = await api('POST', '/api/chats', { agent: AGENT, text: words(random, 6) });
  expect(created.status).toBe(200);
  const chat = (created.body.chat as { id: string }).id;
  const first = await api('GET', chatPath(chat, events + '&partial=1'));
  expect(typeof first.body.base).toBe('string');
  return { chat, page: { messages: msgs(first.body), rest: restOf(first.body), rev: first.body.rev as string, base: first.body.base as string }, truth: first.body, random, members: false, bigs: [], label, events };
}

function take(page: Held, body: Body): Held {
  if (body.same === true) {
    stats.same += 1;
    return page;
  }
  if (body.partial !== true) {
    stats.full += 1;
    return { messages: msgs(body), rest: restOf(body), rev: body.rev as string, base: body.base as string };
  }
  stats.partial += 1;
  const messages = mergeChatMessages(page.messages, { from: body.from as number, after: body.after as number, total: body.total as number, messages: msgs(body) });
  expect(messages).not.toBeNull();
  const rest = Object.fromEntries(Object.entries(page.rest).map(([key, value]) => [key, key in body ? body[key] : value]));
  return { messages: messages ?? [], rest, rev: body.rev as string, base: body.base as string };
}

const askOf = (page: Held, events = '?events=1'): string => events + '&partial=1' + (page.rev === null ? '' : '&known=' + page.rev) + (page.base === null ? '' : '&base=' + page.base);

async function readAgain(run: Run, step: number): Promise<void> {
  const read = await api('GET', chatPath(run.chat, askOf(run.page, run.events)));
  expect(read.status).toBe(200);
  for (const key of ['ticket', 'place']) expect(key in read.body).toBe(true);
  run.page = take(run.page, read.body);
  const fresh = await api('GET', chatPath(run.chat, run.events));
  expect('base' in fresh.body || 'partial' in fresh.body).toBe(false);
  const where = run.label + ', step ' + String(step);
  expect({ where, messages: run.page.messages.map((m) => JSON.stringify(m)) }).toEqual({ where, messages: msgs(fresh.body).map((m) => JSON.stringify(m)) });
  expect({ where, rest: JSON.stringify(run.page.rest) }).toEqual({ where, rest: JSON.stringify(restOf(fresh.body)) });
  expect({ where, rev: run.page.rev }).toEqual({ where, rev: fresh.body.rev as string });
  run.truth = fresh.body;
}

function addLocal(run: Run, message: Msg): void {
  if (!run.page.messages.some((m) => m.id === message.id)) run.page = { ...run.page, messages: [...run.page.messages, message], rev: null };
}

async function send(run: Run): Promise<void> {
  const sent = await api('POST', chatPath(run.chat, '/messages'), { text: words(run.random, 1 + Math.floor(run.random() * 20)) }, run.members && run.random() < 0.3 ? BOB : ALICE);
  expect([200, 409]).toContain(sent.status);
  if (sent.status === 200 && run.random() < 0.6) addLocal(run, sent.body.message as Msg);
}

async function reply(run: Run): Promise<void> {
  const open = msgs(run.truth).filter((m) => m.role === 'user' && m.aside !== true && m.answeredBy === null);
  if (open.length === 0) return send(run);
  const asked = pick(run.random, open);
  const answers = open.filter(() => run.random() < 0.5).map((m) => m.id);
  expect((await agent('/api/agents/chats/reply', { chat: run.chat, message: asked.id, answers, reply: replyBody(run.random) })).status).toBe(200);
}

async function replyAgain(run: Run): Promise<void> {
  const replies = msgs(run.truth).filter((m) => m.role === 'assistant' && m.replyTo !== null);
  if (replies.length === 0) return reply(run);
  const chosen = run.random() < 0.7 ? pick(run.random, replies.slice(-4)) : pick(run.random, replies);
  expect((await agent('/api/agents/chats/reply', { chat: run.chat, message: chosen.replyTo, reply: replyBody(run.random) })).status).toBe(200);
}

async function post(run: Run, again: boolean): Promise<void> {
  const asked = msgs(run.truth).findLast((m) => m.role === 'user' && m.aside !== true);
  const posts = msgs(run.truth).filter((m) => m.role === 'assistant' && m.replyTo === null);
  if (asked === undefined) return send(run);
  const id = again && posts.length > 0 ? pick(run.random, posts).id : newId();
  expect([200, 409, 429]).toContain((await agent('/api/agents/chats/post', { chat: run.chat, id, after: asked.id, reply: replyBody(run.random) })).status);
}

async function spend(run: Run): Promise<void> {
  const worker = run.random() < 0.5 ? null : pick(run.random, ['w1', 'w2']);
  const call = { id: newId(), owner: TEST_OWNER, agent: AGENT, userId: null, origin: 'box', token: null, lane: worker === null ? 'main' : 'workers', kind: worker === null ? 'main' : 'subagent', connection: 'conn0000001', provider: 'codex', model: pick(run.random, ['gpt-6.3-astra', 'claude-opus-5-5']), attempt: 0, outcome: 'ok', status: 200, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, costMicros: 1 + Math.floor(run.random() * 900), ms: 5, firstTokenMs: 1, at: now - 1_000, effort: null, chat: run.chat, worker, parent: null };
  await recordModelCalls(held.db, [call]);
}

async function bulk(run: Run, count: number, size = 40): Promise<void> {
  let asked = '';
  for (let index = 0; index < count; index += 1) {
    const id = newId();
    const user = index % 2 === 0;
    const body = user ? { text: words(run.random, 12) } : replyBody(run.random, size);
    await appendMessage(held.db, { id, chat: run.chat, role: user ? 'user' : 'assistant', author: user ? ALICE : null, replyTo: user ? null : asked, answeredBy: null, body: sealBody(keys, TEST_OWNER, run.chat, id, body), at: now }, user ? [] : [asked]);
    if (user) asked = id;
  }
}

async function big(run: Run): Promise<void> {
  const id = newId();
  const body = { parts: Array.from({ length: 5 }, () => ({ type: 'text', text: words(run.random, 2).repeat(10_000).slice(0, 100_000) })), state: 'done', error: null };
  await appendMessage(held.db, { id, chat: run.chat, role: 'assistant', author: null, replyTo: null, answeredBy: null, body: sealBody(keys, TEST_OWNER, run.chat, id, body), at: now });
  run.bigs.push(id);
}

async function shrink(run: Run): Promise<void> {
  const id = run.bigs.shift();
  if (id === undefined) return big(run);
  await replaceReply(held.db, { chat: run.chat, id, body: sealBody(keys, TEST_OWNER, run.chat, id, replyBody(run.random, 3)) });
}

function garble(run: Run): void {
  const parts = (run.page.base ?? '').split('.');
  const choice = Math.floor(run.random() * 4);
  if (choice === 0) parts[3] = (parts[3] ?? '').slice(1) + 'A';
  else if (choice === 1) parts[0] = '1';
  else if (choice === 2) parts[4] = (parts[4] ?? '').split('').reverse().join('');
  else parts[2] = String(Number(parts[2] ?? 0) + 3);
  run.page = { ...run.page, base: parts.join('.') };
}

async function rename(run: Run): Promise<void> {
  expect((await api('PATCH', chatPath(run.chat, ''), { title: words(run.random, 3) })).status).toBe(200);
}

async function members(run: Run): Promise<void> {
  if ((await api('PATCH', chatPath(run.chat, ''), { members: run.members ? [] : [BOB] })).status === 200) run.members = !run.members;
}

async function tags(run: Run): Promise<void> {
  expect((await api('PUT', chatPath(run.chat, '/tags'), { status: pick(run.random, STATUSES) })).status).toBe(200);
}

async function agentTitle(run: Run): Promise<void> {
  expect([200, 429]).toContain((await agent('/api/agents/chats/title', { chat: run.chat, title: words(run.random, 2) })).status);
}

async function person(run: Run): Promise<void> {
  await held.db.execute(sql`UPDATE users SET name = ${words(run.random, 2)} WHERE id = ${pick(run.random, [ALICE, BOB])}`);
}

async function unread(run: Run): Promise<void> {
  expect((await api('PUT', chatPath(run.chat, '/unread'))).status).toBe(200);
}

async function workers(run: Run): Promise<void> {
  expect((await agent('/api/agents/chats/workers', { chat: run.chat, running: run.random() < 0.5 })).status).toBe(200);
}

type Op = (run: Run) => Promise<void> | void;

const OPS: [number, Op][] = [
  [18, send],
  [14, reply],
  [6, replyAgain],
  [5, (run) => post(run, false)],
  [3, (run) => post(run, true)],
  [3, rename],
  [2, members],
  [2, tags],
  [2, agentTitle],
  [3, person],
  [5, spend],
  [2, unread],
  [2, workers],
  [2, (run) => { run.page = { ...run.page, base: null }; }],
  [2, garble],
  [8, (run) => { now += 1_000 + Math.floor(run.random() * 120_000); }],
];

const BIG_OPS: [number, Op][] = [...OPS, [6, big], [5, shrink]];

function opOf(random: () => number, ops: readonly [number, Op][]): Op {
  const total = ops.reduce((sum, [weight]) => sum + weight, 0);
  let left = random() * total;
  for (const [weight, op] of ops) {
    left -= weight;
    if (left < 0) return op;
  }
  return send;
}

async function sequence(seed: number, steps: number, setup: (run: Run) => Promise<void> = () => Promise.resolve(), ops = OPS, events = '?events=1'): Promise<void> {
  const random = rng(seed);
  const run = await start(random, 'seed ' + String(seed), events);
  await setup(run);
  await readAgain(run, 0);
  for (let step = 1; step <= steps; step += 1) {
    await opOf(random, ops)(run);
    if (random() < 0.7 || step === steps) await readAgain(run, step);
  }
}

const partialShare = (before: Stats): number => (stats.partial - before.partial) / Math.max(1, stats.partial - before.partial + stats.full - before.full);

test('earlier messages page back past both the row and byte cuts, with no gaps or overlap', async () => {
  const run = await start(rng(41), 'history');
  await bulk(run, 504);
  for (let n = 0; n < 8; n += 1) await big(run);
  const latest = msgs((await api('GET', chatPath(run.chat, '?events=1'))).body);
  expect(latest.length).toBeLessThan(8);
  const seqs = latest.map((message) => message.seq);
  while (seqs[0] !== 1) {
    const earlier = await api('GET', chatPath(run.chat, `/messages?before=${String(seqs[0])}`));
    expect(earlier.status).toBe(200);
    const page = msgs(earlier.body);
    expect(page.length).toBeGreaterThan(0);
    expect(page.length).toBeLessThanOrEqual(500);
    expect(page.at(-1)?.seq).toBe(Number(seqs[0]) - 1);
    seqs.unshift(...page.map((message) => message.seq));
  }
  expect(seqs).toEqual(Array.from({ length: 513 }, (_, i) => i + 1));
}, SEQUENCE_MS);

describe('the page copy after each partial read equals a fresh full read', () => {
  test('in 48 random sequences of changes to small chats', async () => {
    const before = { ...stats };
    for (let seed = 1; seed <= 48; seed += 1) await sequence(seed, 24);
    expect(partialShare(before)).toBeGreaterThan(0.75);
  }, SEQUENCE_MS);

  test('in 4 sequences where the chat goes past 500 messages and the window slides', async () => {
    const before = { ...stats };
    for (let seed = 101; seed <= 104; seed += 1) await sequence(seed, 30, (run) => bulk(run, 494));
    expect(partialShare(before)).toBeGreaterThan(0.75);
  }, SEQUENCE_MS);

  test('in 8 sequences read without the change lines, as an older caller of the route does', async () => {
    for (let seed = 301; seed <= 308; seed += 1) await sequence(seed, 20, () => Promise.resolve(), OPS, '?seen=1');
  }, SEQUENCE_MS);

  test('in 3 sequences where big messages move the 4 MiB cut forward, and back when one shrinks', async () => {
    for (let seed = 201; seed <= 203; seed += 1) {
      await sequence(seed, 14, async (run) => {
        await bulk(run, 30);
        for (let n = 0; n < 7; n += 1) await big(run);
      }, BIG_OPS);
    }
  }, SEQUENCE_MS);
});

const FULL_KEYS = ['chat', 'messages', 'models', 'people', 'place', 'replyModels', 'rev', 'spend', 'ticket'];

describe('a read that names what the page holds', () => {
  test('an older page that sends only known gets exactly the answers it got before', async () => {
    const run = await start(rng(7), 'old page');
    const old = await api('GET', chatPath(run.chat, '?events=1'));
    expect(Object.keys(old.body).sort()).toEqual(FULL_KEYS);
    const known = '?events=1&known=' + (old.body.rev as string) + '&base=' + (run.page.base ?? '');
    expect(Object.keys((await api('GET', chatPath(run.chat, known))).body).sort()).toEqual(['place', 'rev', 'same', 'ticket']);
    await send(run);
    expect(Object.keys((await api('GET', chatPath(run.chat, known))).body).sort()).toEqual(FULL_KEYS);
  }, SEQUENCE_MS);

  test('one new message brings only that message, the chat and the parts that changed', async () => {
    const run = await start(rng(8), 'one message');
    await bulk(run, 9);
    await readAgain(run, 0);
    await send(run);
    const read = await api('GET', chatPath(run.chat, '?events=1&partial=1&base=' + (run.page.base ?? '')));
    expect(read.body.partial).toBe(true);
    expect(Object.keys(read.body).sort()).toEqual(['after', 'base', 'chat', 'from', 'messages', 'partial', 'place', 'rev', 'ticket', 'total']);
    expect(msgs(read.body).map((m) => m.seq)).toEqual([11]);
    expect([read.body.from, read.body.after, read.body.total]).toEqual([1, 10, 11]);
  }, SEQUENCE_MS);

  test('a person who only reads gets the watch ticket on a partial answer too', async () => {
    const run = await start(rng(9), 'reader');
    expect((await api('PATCH', chatPath(run.chat, ''), { members: [BOB], readers: [BOB] })).status).toBe(200);
    const first = await api('GET', chatPath(run.chat, '?events=1&partial=1'), undefined, BOB);
    await send(run);
    const read = await api('GET', chatPath(run.chat, '?events=1&partial=1&base=' + (first.body.base as string)), undefined, BOB);
    expect(read.body.partial).toBe(true);
    expect(read.body.ticket).toBe('');
    expect(typeof read.body.watch).toBe('string');
  }, SEQUENCE_MS);

  test('a base the api cannot trust gets the whole chat: another chat, a broken one, or one from before the window', async () => {
    const one = await start(rng(10), 'one');
    const two = await start(rng(11), 'two');
    await bulk(two, 1010);
    const window = (await api('GET', chatPath(two.chat, '?events=1&partial=1'))).body.base as string;
    const [from = '', , upTo = '', , , parts = ''] = window.split('.');
    expect(Number(from)).toBeGreaterThan(501);
    const forged = window.split('.').map((part, index) => (index === 0 ? '1' : part)).join('.');
    const empty = [from, upTo, upTo, 'a'.repeat(43), '', parts].join('.');
    for (const [chat, asked] of [[two.chat, one.page.base ?? ''], [one.chat, 'not.a.base'], [two.chat, forged], [two.chat, empty]]) {
      const read = await api('GET', chatPath(chat ?? '', '?events=1&partial=1&base=' + (asked ?? '')));
      expect(read.body.partial).toBeUndefined();
      expect(typeof read.body.base).toBe('string');
    }
  }, SEQUENCE_MS);

  test('a 500 message chat sends a small part of what a full read sends when one message arrives', async () => {
    const run = await start(rng(12), 'bytes');
    await bulk(run, 499, 400);
    await spend(run);
    await readAgain(run, 0);
    await send(run);
    const full = await api('GET', chatPath(run.chat, '?events=1&known=' + (run.page.rev ?? '')));
    const part = await api('GET', chatPath(run.chat, askOf(run.page)));
    expect(part.body.partial).toBe(true);
    expect(part.text.length * 20).toBeLessThan(full.text.length);
    expect(gzipSync(part.text).length * 10).toBeLessThan(gzipSync(full.text).length);
  }, SEQUENCE_MS);
});
