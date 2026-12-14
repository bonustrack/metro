import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { generateKeyPairSync, randomInt } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { setBearerSessions } from '@metro-labs/http/api-http';
import { signChatTicket, textDigest, type ChatTicketClaims } from '@metro-labs/http/chat-ticket';
import { handleChatRequest } from '../src/chat/api.ts';
import { ChatFiles } from '../src/chat/files.ts';
import { ChatGate } from '../src/chat/tickets.ts';
import { ChatSessions } from '../src/chat/sessions.ts';
import { readWorkerParts } from '../src/claude/worker-files.ts';
import { only, rig, tick } from './chat-rig.ts';

const OWNER = 'org_01TESTOWNER000000';
const AGENT = 'agent000001';
const ALICE = 'user_01ALICE';
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'key-1', privateKey: pair.privateKey };
const keys = { keyFor: (kid: string) => Promise.resolve(kid === 'key-1' ? pair.publicKey : null) };

const ticketOf = (over: Partial<ChatTicketClaims> = {}): string =>
  signChatTicket(signer, { organization: OWNER, agent: AGENT, chat: 'chat0000001', user: ALICE, name: 'Alice', email: 'alice@example.com', admin: false, act: 'send', message: 'msg00000001', digest: textDigest('Hello'), files: [], group: false, ...over });

describe('the chat ticket gate', () => {
  const gate = new ChatGate({ keys, owner: () => OWNER, server: () => AGENT, now: () => Date.now() });

  test('a ticket for this box, this person and this text is spent once, when its turn starts', async () => {
    const token = ticketOf();
    const ticket = await gate.send(token, ALICE, 'Hello');
    expect(ticket).toMatchObject({ message: 'msg00000001', chat: 'chat0000001' });
    expect(() => gate.spend(ticket, () => { throw new ApiError('The agent is still answering in this chat.', 409); })).toThrow('still answering');
    expect(gate.spend(ticket, () => 'started')).toBe('started');
    const again = await gate.send(token, ALICE, 'Hello');
    expect(() => gate.spend(again, () => 'twice')).toThrow('already sent');
  });

  test('another text, person, agent or organization is refused', async () => {
    await expect(gate.send(ticketOf(), ALICE, 'Something else')).rejects.toThrow('does not send');
    await expect(gate.send(ticketOf(), 'user_01BOB', 'Hello')).rejects.toThrow('someone else');
    await expect(gate.send(ticketOf({ agent: 'agent000002' }), ALICE, 'Hello')).rejects.toThrow('another agent');
    await expect(gate.send(ticketOf({ organization: 'org_01TESTSTRANGER00' }), ALICE, 'Hello')).rejects.toThrow('another organization');
    await expect(gate.send(ticketOf({ act: 'view', message: null, digest: null }), ALICE, 'Hello')).rejects.toThrow('does not send');
  });
});

describe('the chat routes', () => {
  let server: Server;
  let base = '';
  const asked: [string, string[]][] = [];
  const made = rig({ asked: (toolUse, users) => { asked.push([toolUse, users]); } });
  const claude = mkdtempSync(join(tmpdir(), 'metro-workers-'));
  const sessions = new ChatSessions({ read: () => Promise.resolve(null), save: () => Promise.resolve(), gone: () => false });

  beforeAll(async () => {
    const users: Record<string, string> = { 'Bearer alice': ALICE, 'Bearer bob': 'user_01BOB' };
    setBearerSessions((req) => {
      const userId = users[req.headers.authorization ?? ''];
      return Promise.resolve(userId === undefined ? null : { subject: OWNER, userId, sessionId: 's', role: 'member' });
    });
    const deps = { gate: new ChatGate({ keys, owner: () => OWNER, server: () => AGENT, now: () => Date.now() }), turns: made.turns, files: new ChatFiles(() => made.dir), sessions, workers: (session: string, worker: string) => readWorkerParts(session, worker, claude), waitMs: 200 };
    server = createServer((req, res) => {
      if (!handleChatRequest(req, res, deps)) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => {
      server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
  });

  afterAll(() => {
    server.close();
    setBearerSessions(null);
    rmSync(made.dir, { recursive: true, force: true });
    rmSync(claude, { recursive: true, force: true });
  });

  const post = (path: string, body: unknown, who: string | null = 'alice'): Promise<Response> =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(who === null ? {} : { authorization: `Bearer ${who}` }) }, body: JSON.stringify(body) });

  test("a worker's steps are read from this chat's own session only, with a view ticket", async () => {
    const SESSION = 'a7fb5be2-f586-40cd-a384-7121b757f759';
    const OTHER = 'b7fb5be2-f586-40cd-a384-7121b757f759';
    const write = (session: string, worker: string, lines: unknown[]): void => {
      const dir = join(claude, 'projects', '-home-agent', session, 'subagents');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `agent-${worker}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\nnot json\n`);
    };
    write(SESSION, 'a765887d700d56a5e', [
      { type: 'user', message: { content: [{ type: 'text', text: 'task' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Done here.' }] } },
    ]);
    write(OTHER, 'otherworker1', [{ type: 'assistant', message: { content: [{ type: 'text', text: 'secret' }] } }]);
    const view = ticketOf({ act: 'view', message: null, digest: null });
    expect((await post('/api/chat/workers/a765887d700d56a5e', { ticket: view })).status).toBe(404);
    sessions.keep('chat0000001', SESSION);
    expect((await post('/api/chat/workers/a765887d700d56a5e', { ticket: view }, null)).status).toBe(401);
    expect((await post('/api/chat/workers/a765887d700d56a5e', {})).status).toBe(403);
    expect(await (await post('/api/chat/workers/a765887d700d56a5e', { ticket: view })).json()).toEqual({ parts: [{ type: 'text', text: 'Done here.' }] });
    expect((await post('/api/chat/workers/otherworker1', { ticket: view })).status).toBe(404);
    expect((await post('/api/chat/workers/a765887d700d56a5e', { ticket: ticketOf({ act: 'view', message: null, digest: null, chat: 'chat0000002' }) })).status).toBe(404);
    for (const dots of ['..', '%2E%2E']) expect((await post(`/api/chat/workers/${dots}`, { ticket: view })).status).toBe(404);
    for (const bad of ['..%2F..%2Fx', 'a.b', 'x'.repeat(65)]) expect((await post(`/api/chat/workers/${bad}`, { ticket: view })).status).toBe(400);
    expect((await post('/api/chat/workers/a/b', { ticket: view })).status).toBe(404);
    const get = await fetch(`${base}/api/chat/workers/a765887d700d56a5e`, { headers: { authorization: 'Bearer alice' } });
    expect(get.status).toBe(405);
  });

  test('a signed-in member starts a turn with a send ticket and reads it with a view ticket', async () => {
    expect((await post('/api/chat/turns', { ticket: ticketOf(), text: 'Hello' }, null)).status).toBe(401);
    const started = await post('/api/chat/turns', { ticket: ticketOf(), text: 'Hello' });
    expect(await started.json()).toEqual({ turn: 'msg00000001' });
    await tick();
    expect(only(made.children).sent[0]).toEqual({ t: 'turn', id: 'msg00000001', prompt: 'Hello', from: { name: 'Alice', email: 'alice@example.com' }, chat: 'chat0000001', resume: null });
    only(made.children).say({ t: 'part', n: 0, part: { type: 'text', text: 'Hi' } });
    await tick();
    const view = ticketOf({ act: 'view', message: null, digest: null });
    const read = await post('/api/chat/turns/msg00000001/events', { ticket: view, after: 0 });
    expect(await read.json()).toMatchObject({ seq: 1, done: false, events: [{ t: 'part', n: 0 }] });
    const opened = Date.now();
    const snapshot = await post('/api/chat/turns/msg00000001/events', { ticket: view, after: Number.MAX_SAFE_INTEGER });
    expect(await snapshot.json()).toMatchObject({ seq: 1, done: false, events: [], parts: [{ type: 'text', text: 'Hi' }] });
    expect(Date.now() - opened).toBeLessThan(1000);
    const otherChat = ticketOf({ act: 'view', message: null, digest: null, chat: 'chat0000002' });
    expect((await post('/api/chat/turns/msg00000001/events', { ticket: otherChat, after: 0 })).status).toBe(404);
    expect((await post('/api/chat/turns/nope/events', { ticket: view, after: 0 })).status).toBe(404);
    expect((await post('/api/chat/turns/msg00000001/answer', { ticket: view, approval: 'ABCDE', allow: true })).status).toBe(400);
    expect((await post('/api/chat/turns/msg00000001/answer', { ticket: view, approval: 'abcdl', allow: true })).status).toBe(400);
    only(made.children).say({ t: 'ask', id: 'abcde', of: ['msg00000001'] });
    await tick();
    const bob = ticketOf({ act: 'view', message: null, digest: null, user: 'user_01BOB' });
    const refused = await post('/api/chat/turns/msg00000001/answer', { ticket: bob, approval: 'abcde', allow: true }, 'bob');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: 'Only the person this approval works for can answer it.' });
    expect((await post('/api/chat/live/answer', { ticket: bob, approval: 'abcde', allow: true }, 'bob')).status).toBe(403);
    expect(only(made.children).sent.some((line) => line.t === 'answer')).toBe(false);
    expect((await post('/api/chat/turns/msg00000001/answer', { ticket: bob, approval: 'bcdef', allow: true }, 'bob')).status).toBe(200);
    expect((await post('/api/chat/turns/msg00000001/answer', { ticket: view, approval: 'abcde', allow: true })).status).toBe(200);
    expect((await post('/api/chat/turns/msg00000001/other', { ticket: view })).status).toBe(404);
  });

  test('a message sent while the agent answers goes into the same session, and a stop through it answers it as stopped', async () => {
    const second = ticketOf({ message: 'msg00000002' });
    const queued = await post('/api/chat/turns', { ticket: second, text: 'Hello' });
    expect(await queued.json()).toEqual({ turn: 'msg00000002', queued: true });
    expect((await post('/api/chat/turns', { ticket: second, text: 'Hello' })).status).toBe(403);
    await tick();
    expect(only(made.children).sent.at(-1)).toMatchObject({ t: 'turn', id: 'msg00000002', prompt: 'Hello' });
    const view = ticketOf({ act: 'view', message: null, digest: null });
    const running = await (await post('/api/chat/turns/msg00000001/events', { ticket: view, after: 1 })).json();
    expect(running).toMatchObject({ seq: 1, done: false, answers: ['msg00000001'], queued: [] });
    const otherChat = ticketOf({ act: 'view', message: null, digest: null, chat: 'chat0000002' });
    expect((await post('/api/chat/turns/msg00000002/events', { ticket: otherChat, after: 0 })).status).toBe(404);
    expect(await (await post('/api/chat/turns/msg00000002/stop', { ticket: view })).json()).toEqual({ stopping: true });
    await tick();
    expect(only(made.children).sent.at(-1)).toEqual({ t: 'stop' });
    only(made.children).say({ t: 'done', r: 'msg00000002', state: 'stopped', error: null });
    only(made.children).say({ t: 'done', r: 'msg00000001', state: 'stopped', error: null });
    await tick(40);
    expect(await (await post('/api/chat/turns/msg00000002/events', { ticket: view, after: 0 })).json()).toMatchObject({ done: true, state: 'stopped', answers: ['msg00000002'], queued: [] });
    expect(made.posted.map((saved) => [saved.message, saved.reply.state])).toEqual([['msg00000002', 'stopped'], ['msg00000001', 'stopped']]);
    const again = await post('/api/chat/turns', { ticket: ticketOf({ message: 'msg00000002' }), text: 'Hello' });
    expect(await again.json()).toEqual({ turn: 'msg00000002' });
    expect(made.children).toHaveLength(1);
  });

  test('the live view answers what runs in the background, its workers are stopped and its approvals answered through it', async () => {
    const view = ticketOf({ act: 'view', message: null, digest: null });
    only(made.children).say({ t: 'workers', workers: [{ id: 'toolu_w1', steps: 3 }] });
    await tick();
    expect(await (await post('/api/chat/live', { ticket: view })).json()).toMatchObject({ alive: true, workers: [{ id: 'toolu_w1', steps: 3 }], post: null });
    expect(await (await post('/api/chat/live/answer', { ticket: view, approval: 'abcde', allow: false })).json()).toEqual({ answered: true });
    expect((await post('/api/chat/live/answer', { ticket: view, approval: 'nope', allow: false })).status).toBe(400);
    expect(await (await post('/api/chat/live/stop', { ticket: view })).json()).toEqual({ stopping: true });
    const other = ticketOf({ act: 'view', message: null, digest: null, chat: 'chat0000002' });
    expect(await (await post('/api/chat/live/stop', { ticket: other })).json()).toEqual({ stopping: false });
    expect(await (await post('/api/chat/live/answer', { ticket: other, approval: 'abcde', allow: true })).json()).toEqual({ answered: false });
    expect((await post('/api/chat/live', { ticket: view }, null)).status).toBe(401);
    expect(only(made.children).sent.slice(-2)).toEqual([{ t: 'answer', id: 'abcde', allow: false }, { t: 'stop-workers' }]);
  });

  test('an admin of the organization reaches metro chat marked as one, and a member is not marked', async () => {
    const admin = ticketOf({ chat: 'chat0000005', message: 'msg00000005', admin: true });
    expect((await post('/api/chat/turns', { ticket: admin, text: 'Hello' })).status).toBe(200);
    await tick();
    expect(made.children.at(-1)?.sent[0]).toMatchObject({ from: { name: 'Alice', email: 'alice@example.com', admin: true } });
    made.children.at(-1)?.exit(0);
    await tick(40);
    const member = ticketOf({ chat: 'chat0000006', message: 'msg00000006' });
    expect((await post('/api/chat/turns', { ticket: member, text: 'Hello' })).status).toBe(200);
    await tick();
    expect(made.children.at(-1)?.sent[0]?.from).toEqual({ name: 'Alice', email: 'alice@example.com' });
    made.children.at(-1)?.exit(0);
    await tick(40);
  });

  test('the effort the person chose reaches metro chat, and anything that is not a chat effort is dropped', async () => {
    const chosen = ticketOf({ chat: 'chat0000003', message: 'msg00000003' });
    expect((await post('/api/chat/turns', { ticket: chosen, text: 'Hello', effort: 'max' })).status).toBe(200);
    await tick();
    expect(made.children.at(-1)?.sent[0]).toMatchObject({ t: 'turn', prompt: 'Hello', effort: 'max' });
    const odd = ticketOf({ chat: 'chat0000004', message: 'msg00000004' });
    expect((await post('/api/chat/turns', { ticket: odd, text: 'Hello', effort: 'xhigh' })).status).toBe(200);
    await tick();
    expect(made.children.at(-1)?.sent[0]).not.toHaveProperty('effort');
  });

  test('a call the chat session makes for a message is tied to that message\'s author, the one Try again keeps', async () => {
    const ticket = ticketOf({ chat: 'chat0000009', message: 'msg00000009', digest: textDigest('Again'), author: 'user_01BOB' });
    expect((await post('/api/chat/turns', { ticket, text: 'Again' })).status).toBe(200);
    const child = only(made.children, made.children.length - 1);
    child.say({ t: 'call', id: 'toolu_try', of: ['msg00000009'] });
    child.say({ t: 'call', id: 'toolu_other', of: ['msg00000001'] });
    await tick();
    expect(asked).toEqual([['toolu_try', ['user_01BOB']], ['toolu_other', []]]);
  });

  test('the model the person picked reaches metro chat with the turn, and one that names no account and model is dropped', async () => {
    for (const child of made.children) child.exit(0);
    await tick(40);
    const model = { connection: 'connAAAAAAA', model: 'deepseek/v4:free' };
    const picked = ticketOf({ chat: 'chat0000011', message: 'msg00000011' });
    expect((await post('/api/chat/turns', { ticket: picked, text: 'Hello', model })).status).toBe(200);
    await tick();
    expect(made.children.at(-1)?.sent[0]).toMatchObject({ t: 'turn', prompt: 'Hello', model });
    const odd = ticketOf({ chat: 'chat0000012', message: 'msg00000012' });
    expect((await post('/api/chat/turns', { ticket: odd, text: 'Hello', model: { connection: 'connAAAAAAA', model: 'x\nx-metro-key: stolen' } })).status).toBe(200);
    await tick();
    expect(made.children.at(-1)?.sent[0]).not.toHaveProperty('model');
  });
});
