import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { generateKeyPairSync, randomInt } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { setBearerSessions } from '@metro-labs/http/api-http';
import { signChatTicket, textDigest, type ChatTicketClaims } from '@metro-labs/http/chat-ticket';
import { handleChatRequest, type ChatApiDeps } from '../src/chat/api.ts';
import { ChatFiles } from '../src/chat/files.ts';
import { ChatStreams } from '../src/chat/stream.ts';
import { ChatGate } from '../src/chat/tickets.ts';
import { only, rig, tick, until } from './chat-rig.ts';

const OWNER = 'org_01TESTOWNER000000';
const AGENT = 'agent000001';
const ALICE = 'user_01ALICE';
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'key-1', privateKey: pair.privateKey };
const keys = { keyFor: (kid: string) => Promise.resolve(kid === 'key-1' ? pair.publicKey : null) };

const ticketOf = (over: Partial<ChatTicketClaims> = {}): string =>
  signChatTicket(signer, { organization: OWNER, agent: AGENT, chat: 'chat0000001', user: ALICE, name: 'Alice', email: 'alice@example.com', admin: false, act: 'send', message: 'msg00000001', digest: textDigest('Hello'), files: [], group: false, ...over });

const viewTicket = (over: Partial<ChatTicketClaims> = {}): string => ticketOf({ act: 'view', message: null, digest: null, ...over });

interface Frame {
  id: string | null;
  event: string | null;
  data: string | null;
  comment: string | null;
}

function frameOf(block: string): Frame {
  const frame: Frame = { id: null, event: null, data: null, comment: null };
  for (const line of block.split('\n')) {
    const at = line.indexOf(':');
    const name = line.slice(0, at);
    const value = line.slice(at + 2);
    if (name === '') frame.comment = value;
    else if (name === 'id' || name === 'event') frame[name] = value;
    else if (name === 'data') frame.data = frame.data === null ? value : `${frame.data}\n${value}`;
  }
  return frame;
}

class Reader {
  readonly frames: Frame[] = [];
  ended = false;
  private rest = '';

  constructor(readonly res: Response) {
    this.pump().catch(() => {
      this.ended = true;
    });
  }

  private async pump(): Promise<void> {
    const body = this.res.body;
    if (body === null) throw new Error('no body');
    const reader = body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      this.rest += decoder.decode(value, { stream: true });
      const blocks = this.rest.split('\n\n');
      this.rest = blocks.pop() ?? '';
      for (const block of blocks) this.frames.push(frameOf(block));
    }
    this.ended = true;
  }

  views(): Record<string, unknown>[] {
    return this.frames.filter((frame) => frame.data !== null && frame.event === null).map((frame) => JSON.parse(frame.data ?? '') as Record<string, unknown>);
  }

  ids(): (string | null)[] {
    return this.frames.filter((frame) => frame.data !== null).map((frame) => frame.id);
  }
}

describe('the chat streams', () => {
  let server: Server;
  let base = '';
  const made = rig();
  const clock = { at: Date.now() };
  const streams = new ChatStreams({ max: 3, beatMs: 60, now: () => clock.at });

  beforeAll(async () => {
    setBearerSessions((req) => {
      if (req.headers.authorization === 'Bearer gina') return Promise.reject(new ApiError('this machine belongs to another organization', 403));
      return Promise.resolve(req.headers.authorization === 'Bearer alice' ? { subject: OWNER, userId: ALICE, sessionId: 's', role: 'member' } : null);
    });
    const deps: ChatApiDeps = { gate: new ChatGate({ keys, owner: () => OWNER, server: () => AGENT, now: () => Date.now() }), turns: made.turns, files: new ChatFiles(() => made.dir), waitMs: 200, streams };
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
  });

  const post = (path: string, body: unknown, who: string | null = 'alice', signal?: AbortSignal): Promise<Response> =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...(who === null ? {} : { authorization: `Bearer ${who}` }) }, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });

  test('a stream needs the bearer and a view ticket for this chat: refusals are 403 or 404, never a stream', async () => {
    expect((await post('/api/chat/turns', { ticket: ticketOf(), text: 'Hello' })).status).toBe(200);
    await tick();
    expect((await post('/api/chat/turns/msg00000001/stream', { ticket: viewTicket(), after: 0 }, null)).status).toBe(401);
    const stale = await post('/api/chat/turns/msg00000001/stream', { ticket: 'not-a-ticket', after: 0 });
    expect(stale.status).toBe(403);
    expect(stale.headers.get('content-type')).toContain('application/json');
    expect(await stale.json()).toEqual({ error: 'This chat needs a fresh ticket from metro.box. Reload the chat.' });
    expect((await post('/api/chat/turns/msg00000001/stream', { ticket: viewTicket({ user: 'user_01BOB' }), after: 0 })).status).toBe(403);
    expect((await post('/api/chat/turns/msg00000001/stream', { ticket: viewTicket(), after: 0 }, 'gina')).status).toBe(403);
    expect((await post('/api/chat/turns/msg00000001/stream', { ticket: viewTicket({ chat: 'chat0000002' }), after: 0 })).status).toBe(404);
    expect((await post('/api/chat/live/stream', { ticket: 'not-a-ticket' })).status).toBe(403);
    expect((await fetch(`${base}/api/chat/live/stream`, { method: 'GET' })).status).toBe(405);
    expect(streams.count).toBe(0);
  });

  test('a stream sends the reply as it grows, one id per change, beats while quiet, and ends with the saved reply', async () => {
    const stream = new Reader(await post('/api/chat/turns/msg00000001/stream', { ticket: viewTicket(), after: Number.MAX_SAFE_INTEGER }));
    expect(stream.res.headers.get('content-type')).toBe('text/event-stream');
    await until(() => stream.views().length === 1);
    expect(stream.frames[0]?.comment).toBe('open');
    expect(stream.views()[0]).toMatchObject({ seq: 0, done: false, parts: [], answers: ['msg00000001'] });
    const child = only(made.children);
    child.say({ t: 'part', r: 'msg00000001', n: 0, part: { type: 'text', text: 'Hi' } });
    await until(() => stream.views().length === 2);
    expect(stream.views()[1]).toMatchObject({ seq: 1, events: [{ t: 'part', n: 0 }], parts: null });
    await until(() => stream.frames.filter((frame) => frame.comment === 'beat').length >= 2);
    child.say({ t: 'delta', r: 'msg00000001', n: 0, d: ' there' });
    await until(() => stream.views().length === 3);
    expect(stream.views()[2]).toMatchObject({ seq: 2, events: [{ t: 'delta', n: 0, d: ' there' }] });
    expect(stream.ids()).toEqual(['0', '1', '2']);
    child.say({ t: 'done', r: 'msg00000001', state: 'done', error: null });
    await until(() => stream.ended);
    expect(stream.views().at(-1)).toMatchObject({ done: true, state: 'done', delivery: 'saved' });
    expect(made.posted.map((saved) => saved.message)).toEqual(['msg00000001']);
    expect(streams.count).toBe(0);
  });

  test('a stream opened again after an id carries on from there, and a finished reply answers once and ends', async () => {
    const resumed = new Reader(await post('/api/chat/turns/msg00000001/stream', { ticket: viewTicket(), after: 1 }));
    await until(() => resumed.ended);
    const views = resumed.views();
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ seq: 3, events: [{ t: 'delta', d: ' there' }, { t: 'done', state: 'done' }], parts: null, done: true, delivery: 'saved' });
  });

  test('the live view streams what runs in the background and ends when its ticket runs out', async () => {
    expect((await post('/api/chat/turns', { ticket: ticketOf({ message: 'msg00000002' }), text: 'Hello' })).status).toBe(200);
    await tick();
    const live = new Reader(await post('/api/chat/live/stream', { ticket: viewTicket() }));
    await until(() => live.views().length === 1);
    expect(live.views()[0]).toMatchObject({ alive: true, workers: [] });
    only(made.children).say({ t: 'workers', workers: [{ id: 'toolu_w1', steps: 3 }] });
    await until(() => live.views().length === 2);
    expect(live.views()[1]).toMatchObject({ alive: true, workers: [{ id: 'toolu_w1', steps: 3 }] });
    const first = Number(live.ids()[0]);
    expect(Number(live.ids()[1])).toBeGreaterThan(first);
    clock.at += 60 * 60_000;
    await until(() => live.ended);
    expect(streams.count).toBe(0);
  });

  test('a person who leaves mid-stream frees the stream, and the cap answers 429 with no stream', async () => {
    const leaving = new AbortController();
    const held = await Promise.all([1, 2, 3].map(() => post('/api/chat/live/stream', { ticket: viewTicket() }, 'alice', leaving.signal)));
    expect(held.map((res) => res.status)).toEqual([200, 200, 200]);
    await until(() => streams.count === 3);
    const full = await post('/api/chat/live/stream', { ticket: viewTicket() });
    expect(full.status).toBe(429);
    expect(await full.json()).toEqual({ error: 'The agent has too many live chat streams open. Try again in a moment.' });
    leaving.abort();
    await until(() => streams.count === 0);
    only(made.children).say({ t: 'workers', workers: [] });
    await tick(150);
    const closing = new AbortController();
    const again = new Reader(await post('/api/chat/live/stream', { ticket: viewTicket() }, 'alice', closing.signal));
    await until(() => again.views().length === 1);
    expect(again.views()[0]).toMatchObject({ alive: true, workers: [] });
    closing.abort();
    await until(() => streams.count === 0);
  });

  test("a follow-up taken by the chat's kept session streams its reply the same way, from the same process", async () => {
    const chat = 'chat0000003';
    expect((await post('/api/chat/turns', { ticket: ticketOf({ chat, message: 'msg00000003' }), text: 'Hello' })).status).toBe(200);
    await tick();
    const child = only(made.children, made.children.length - 1);
    child.say({ t: 'took', r: 'msg00000003' });
    child.say({ t: 'done', r: 'msg00000003', state: 'done', error: null });
    child.say({ t: 'idle' });
    await until(() => made.posted.some((saved) => saved.message === 'msg00000003'));
    await tick(20);
    const count = made.children.length;
    expect((await post('/api/chat/turns', { ticket: ticketOf({ chat, message: 'msg00000004' }), text: 'Hello' })).status).toBe(200);
    const stream = new Reader(await post('/api/chat/turns/msg00000004/stream', { ticket: viewTicket({ chat }), after: Number.MAX_SAFE_INTEGER }));
    await until(() => stream.views().length === 1);
    expect(made.children).toHaveLength(count);
    expect(child.sent.map((line) => line.t)).toEqual(['turn', 'turn']);
    child.say({ t: 'took', r: 'msg00000004' });
    child.say({ t: 'part', r: 'msg00000004', n: 0, part: { type: 'text', text: 'Again' } });
    await until(() => stream.views().length === 2);
    expect(stream.views()[1]).toMatchObject({ events: [{ t: 'part', n: 0 }] });
    child.say({ t: 'done', r: 'msg00000004', state: 'done', error: null });
    await until(() => stream.ended);
    expect(stream.views().at(-1)).toMatchObject({ done: true, state: 'done', delivery: 'saved' });
    expect(streams.count).toBe(0);
  });

  test('a reply that leaves the box mid-stream ends the stream with a failure event, and a broken read never kills the daemon', async () => {
    let reads = 0;
    const feed = (fail: Error) => ({
      read: (after: number): Promise<{ seq: number }> => {
        reads += 1;
        return after < 0 ? Promise.resolve({ seq: 1 }) : Promise.reject(fail);
      },
      key: (view: { seq: number }) => String(view.seq),
      ended: () => false,
    });
    const failures = [new ApiError('The agent has no reply in progress for this message.', 404), new Error('boom')];
    const local = createServer((req, res) => {
      const fail = failures.shift() ?? new Error('none left');
      streams.serve(req, res, feed(fail), { after: -1, expiresAt: Date.now() + 60_000 }).catch(() => undefined);
    });
    await new Promise<void>((resolve) => {
      local.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
    });
    const url = `http://127.0.0.1:${String((local.address() as { port: number }).port)}/`;
    for (const want of [{ status: 404, error: 'The agent has no reply in progress for this message.' }, { status: 500, error: 'chat failed' }]) {
      const stream = new Reader(await fetch(url, { method: 'POST' }));
      await until(() => stream.ended);
      const failure = stream.frames.find((frame) => frame.event === 'failure');
      expect(JSON.parse(failure?.data ?? '{}')).toEqual(want);
      expect(stream.views()).toEqual([{ seq: 1 }]);
    }
    expect(reads).toBe(4);
    expect(streams.count).toBe(0);
    local.close();
  });
});
