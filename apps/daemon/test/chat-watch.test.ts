import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatFile } from '@metro-labs/core/chat';
import { ApiError } from '@metro-labs/http/api-error';
import { setBearerSessions } from '@metro-labs/http/api-http';
import { signChatTicket, textDigest, type ChatTicketClaims } from '@metro-labs/http/chat-ticket';
import { Browsers } from '../src/browser/browsers.ts';
import { Phones } from '../src/browser/phones.ts';
import { handleChatRequest, type ChatApiDeps } from '../src/chat/api.ts';
import { ChatFiles } from '../src/chat/files.ts';
import { handleChatFileRequest } from '../src/chat/files-api.ts';
import { ChatGate } from '../src/chat/tickets.ts';
import { only, rig, tick } from './chat-rig.ts';
import { serveApi, type Served } from './serve.ts';

const OWNER = 'org_01TESTOWNER000000';
const AGENT = 'agent000001';
const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const GINA = 'user_01GINA';
const CHAT = 'chat0000001';
const TURN = 'msg00000001';
const READ_ONLY = { error: 'You can read this chat, not write in it.' };
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'key-1', privateKey: pair.privateKey };
const keys = { keyFor: (kid: string) => Promise.resolve(kid === 'key-1' ? pair.publicKey : null) };
const PNG: ChatFile = { id: 'file0000001', name: 'chart.png', type: 'image/png', size: 5 };

const ticketOf = (over: Partial<ChatTicketClaims> = {}): string =>
  signChatTicket(signer, { organization: OWNER, agent: AGENT, chat: CHAT, user: ALICE, name: 'Alice', email: 'alice@example.com', admin: false, act: 'send', message: TURN, digest: textDigest('Hello'), files: [PNG], group: true, ...over });

const watchOf = (over: Partial<ChatTicketClaims> = {}): string => ticketOf({ act: 'watch', message: null, digest: null, files: [], user: BOB, name: 'Bob', ...over });
const viewOf = (over: Partial<ChatTicketClaims> = {}): string => ticketOf({ act: 'view', message: null, digest: null, files: [], ...over });

describe('the chat ticket gate and a watch ticket', () => {
  const gate = new ChatGate({ keys, owner: () => OWNER, server: () => AGENT, now: () => Date.now() });
  const bob = { userId: BOB };

  test('reading takes a watch ticket, and everything that writes refuses it as read only', async () => {
    expect(await gate.read(watchOf(), bob)).toMatchObject({ act: 'watch', user: BOB, chat: CHAT, message: null });
    expect(await gate.read(viewOf({ user: BOB }), bob)).toMatchObject({ act: 'view' });
    await expect(gate.check(watchOf(), bob)).rejects.toThrow(READ_ONLY.error);
    await expect(gate.send(watchOf(), bob, 'Hello')).rejects.toThrow(READ_ONLY.error);
    await expect(gate.fileOf(watchOf(), bob, TURN, PNG.id)).rejects.toThrow(READ_ONLY.error);
    expect(await gate.check(viewOf({ user: BOB }), bob)).toMatchObject({ act: 'view' });
  });

  test('a watch ticket keeps every other check: person, agent, organization, freshness and the guest mark', async () => {
    await expect(gate.read(watchOf(), { userId: ALICE })).rejects.toThrow('someone else');
    await expect(gate.read(watchOf({ agent: 'agent000002' }), bob)).rejects.toThrow('another agent');
    await expect(gate.read(watchOf({ organization: 'org_01TESTSTRANGER00' }), bob)).rejects.toThrow('another organization');
    const stale = signChatTicket(signer, { organization: OWNER, agent: AGENT, chat: CHAT, user: BOB, name: 'Bob', email: null, admin: false, act: 'watch', message: null, digest: null, files: [], group: true }, Date.now() - 5 * 60_000);
    await expect(gate.read(stale, bob)).rejects.toThrow('fresh ticket');
    const gina = { userId: GINA, outside: new ApiError('this machine belongs to another organization', 403) };
    await expect(gate.read(watchOf({ user: GINA }), gina)).rejects.toThrow('another organization');
    expect(await gate.read(watchOf({ user: GINA, guest: true }), gina)).toMatchObject({ act: 'watch', guest: true });
    await expect(gate.check(watchOf({ user: GINA, guest: true }), gina)).rejects.toThrow(READ_ONLY.error);
  });
});

describe('the chat routes with a watch ticket', () => {
  const home = mkdtempSync(join(tmpdir(), 'metro-chat-watch-'));
  const files = new ChatFiles(() => join(home, 'chat-files'));
  const made = rig();
  let browser: string | null = null;
  const browsers = new Browsers({
    allowed: () => Promise.resolve(true),
    show: (_chat, id) => { browser = id; },
    start: () => Promise.resolve({ watch: () => undefined, run: () => Promise.resolve({ text: 'ok' }), stop: () => Promise.resolve() }),
  });
  const phones = new Phones({ allowed: (_chat, { by }) => Promise.resolve(by === ALICE) });
  let server: Served;
  let base = '';

  beforeAll(async () => {
    const users: Record<string, string> = { 'Bearer alice': ALICE, 'Bearer bob': BOB };
    setBearerSessions((req) => {
      if (req.headers.authorization === 'Bearer gina') return Promise.reject(new ApiError('this machine belongs to another organization', 403));
      const userId = users[req.headers.authorization ?? ''];
      return Promise.resolve(userId === undefined ? null : { subject: OWNER, userId, sessionId: 's', role: 'member' });
    });
    const outsider = (req: IncomingMessage): Promise<string | null> => Promise.resolve(req.headers.authorization === 'Bearer gina' ? GINA : null);
    const deps: ChatApiDeps = { gate: new ChatGate({ keys, owner: () => OWNER, server: () => AGENT, now: () => Date.now(), outsider }), turns: made.turns, browsers, phones, files, waitMs: 200 };
    server = await serveApi((req, res) => handleChatRequest(req, res, deps) || handleChatFileRequest(req, res, deps));
    base = server.base;
  });

  afterAll(async () => {
    await server.close();
    setBearerSessions(null);
    rmSync(made.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  const post = (path: string, body: unknown, who = 'bob', signal?: AbortSignal): Promise<Response> =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: `Bearer ${who}` }, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });

  const fileRequest = (method: 'GET' | 'PUT', ticket: string, who: string, body?: string): Promise<Response> =>
    fetch(`${base}/api/chat/files/${method === 'PUT' ? TURN : CHAT}/${PNG.id}`, { method, headers: { authorization: `Bearer ${who}`, 'x-metro-chat-ticket': ticket, ...(body === undefined ? {} : { 'content-type': 'application/octet-stream' }) }, ...(body === undefined ? {} : { body }) });

  async function opens(path: string, body: unknown, who = 'bob'): Promise<{ status: number; type: string | null }> {
    const control = new AbortController();
    const res = await post(path, body, who, control.signal);
    const opened = { status: res.status, type: res.headers.get('content-type') };
    control.abort();
    await res.body?.cancel().catch(() => undefined);
    return opened;
  }

  async function refusedAsReadOnly(res: Promise<Response>): Promise<void> {
    const answer = await res;
    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual(READ_ONLY);
  }

  test('a writer uploads a file and starts the reply, then a reader with a watch ticket reads the reply, the live view and the file', async () => {
    expect((await fileRequest('PUT', ticketOf(), 'alice', 'HELLO')).status).toBe(200);
    expect((await post('/api/chat/turns', { ticket: ticketOf(), text: 'Hello' }, 'alice')).status).toBe(200);
    await tick();
    only(made.children).say({ t: 'part', n: 0, part: { type: 'text', text: 'Hi' } });
    only(made.children).say({ t: 'workers', workers: [{ id: 'toolu_w1', steps: 2 }] });
    await tick();
    const read = await post(`/api/chat/turns/${TURN}/events`, { ticket: watchOf(), after: Number.MAX_SAFE_INTEGER });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ done: false, parts: [{ type: 'text', text: 'Hi' }] });
    expect(await (await post('/api/chat/live', { ticket: watchOf() })).json()).toMatchObject({ alive: true, workers: [{ id: 'toolu_w1', steps: 2 }] });
    expect(await opens(`/api/chat/turns/${TURN}/stream`, { ticket: watchOf(), after: 0 })).toEqual({ status: 200, type: 'text/event-stream' });
    expect(await opens('/api/chat/live/stream', { ticket: watchOf() })).toEqual({ status: 200, type: 'text/event-stream' });
    const file = await fileRequest('GET', watchOf(), 'bob');
    expect(file.status).toBe(200);
    expect(await file.text()).toBe('HELLO');
    expect((await fileRequest('GET', watchOf({ chat: 'chat0000002' }), 'bob')).status).toBe(404);
    expect((await post(`/api/chat/turns/${TURN}/events`, { ticket: watchOf({ chat: 'chat0000002' }), after: 0 })).status).toBe(404);
  });

  test('only a member who may write connects a phone, with their own ticket', async () => {
    const issue = (ticket: string, who: string): Promise<Response> => post('/api/chat/phone-browser/tickets', { ticket }, who);
    expect((await issue(viewOf(), 'nobody')).status).toBe(401);
    for (const [ticket, who] of [[viewOf(), 'bob'], [viewOf({ user: BOB }), 'bob'], [watchOf(), 'bob'], [ticketOf(), 'alice'], [viewOf({ user: GINA, guest: true }), 'gina']] as const) expect((await issue(ticket, who)).status).toBe(403);
    const { path } = await (await issue(viewOf(), 'alice')).json() as { path: string };
    expect(path).toMatch(/^\/api\/chat\/phone-browser\/[\w-]{43}$/);
    expect(phones.take(path.split('/').at(-1) ?? '')).not.toBeNull();
  });

  test('the browser exchanges only a matching read ticket and bearer for a one-time path', async () => {
    await browsers.run({ chat: CHAT, by: ALICE, stream: 'stream00001' }, { action: 'open', url: 'https://example.com/' });
    const issue = (ticket: string, who: string, id = browser): Promise<Response> => post('/api/chat/browser/tickets', { ticket, id }, who);
    try {
      expect((await issue(watchOf(), 'nobody')).status).toBe(401);
      expect((await issue(watchOf(), 'alice')).status).toBe(403);
      expect((await issue(ticketOf(), 'alice')).status).toBe(403);
      expect((await issue(watchOf({ chat: 'chat0000002' }), 'bob')).status).toBe(404);
      expect((await issue(viewOf(), 'alice', 'browser0000')).status).toBe(404);
      for (const [ticket, who] of [[watchOf(), 'bob'], [viewOf(), 'alice'], [watchOf({ user: GINA, guest: true }), 'gina']] as const) {
        const response = await issue(ticket, who);
        expect(response.status).toBe(200);
        const { path } = await response.json() as { path: string };
        expect(path).toMatch(/^\/api\/chat\/browser\/[\w-]{43}$/);
        const key = path.split('/').at(-1) ?? '';
        expect(browsers.take(key)).not.toBeNull();
        expect(browsers.take(key)).toBeNull();
      }
    } finally {
      await browsers.stop();
    }
  });

  test('every route that changes something refuses a watch ticket with 403, and nothing reaches the session', async () => {
    only(made.children).say({ t: 'ask', id: 'abcde', of: [TURN] });
    await tick();
    const before = only(made.children).sent.length;
    await refusedAsReadOnly(post('/api/chat/turns', { ticket: watchOf(), text: 'Hello' }));
    await refusedAsReadOnly(post(`/api/chat/turns/${TURN}/stop`, { ticket: watchOf() }));
    await refusedAsReadOnly(post(`/api/chat/turns/${TURN}/answer`, { ticket: watchOf(), approval: 'abcde', allow: true }));
    await refusedAsReadOnly(post('/api/chat/live/stop', { ticket: watchOf() }));
    await refusedAsReadOnly(post('/api/chat/live/answer', { ticket: watchOf(), approval: 'abcde', allow: true }));
    await refusedAsReadOnly(fileRequest('PUT', watchOf(), 'bob', 'HELLO'));
    await refusedAsReadOnly(post(`/api/chat/turns/${TURN}/answer`, { ticket: watchOf({ user: GINA, guest: true }), approval: 'abcde', allow: true }, 'gina'));
    expect(only(made.children).sent).toHaveLength(before);
  });

  test('a guest who only reads watches with a guest watch ticket, and a view ticket still stops and answers', async () => {
    const guest = watchOf({ user: GINA, name: 'Gina', email: 'gina@outside.example', guest: true });
    expect((await post(`/api/chat/turns/${TURN}/events`, { ticket: guest, after: Number.MAX_SAFE_INTEGER }, 'gina')).status).toBe(200);
    expect((await fileRequest('GET', guest, 'gina')).status).toBe(200);
    expect((await post(`/api/chat/turns/${TURN}/events`, { ticket: watchOf({ user: GINA }), after: 0 }, 'gina')).status).toBe(403);
    expect(await (await post(`/api/chat/turns/${TURN}/answer`, { ticket: viewOf(), approval: 'abcde', allow: false }, 'alice')).json()).toEqual({ answered: true });
    expect(await (await post('/api/chat/live/stop', { ticket: viewOf() }, 'alice')).json()).toEqual({ stopping: true });
    expect(await (await post(`/api/chat/turns/${TURN}/stop`, { ticket: viewOf() }, 'alice')).json()).toEqual({ stopping: true });
    await tick();
    expect(only(made.children).sent.slice(-3)).toEqual([{ t: 'answer', id: 'abcde', allow: false }, { t: 'stop-workers' }, { t: 'stop' }]);
    only(made.children).exit(0);
    await tick(40);
  });
});
