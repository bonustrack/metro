import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { WebSocket as Watcher } from 'ws';
import { Browsers } from '../src/browser/browsers.ts';
import { Cast } from '../src/browser/cast.ts';
import { browserSockets } from '../src/browser/socket.ts';
import { attachTerminalSockets } from '../src/terminal/socket.ts';
import { tick, until } from './chat-rig.ts';
import { serve, type Served } from './serve.ts';

const actor = { chat: 'chat0000001', stream: 'stream00001', by: 'user_01ALICE' };
const command = { action: 'open' as const, url: 'https://example.com/path?query=private#fragment' };
const calls: string[] = [];
let access = true;
let id: string | null = null;
let browsers: Browsers;
let cast: Cast;
let watcher: Watcher;
let server: Served;

beforeEach(async () => {
  access = true;
  calls.length = 0;
  browsers = new Browsers({
    checkMs: 50,
    show: (_chat, next) => { id = next; },
    allowed: (_chat, proof) => Promise.resolve('by' in proof || access),
    start: (ended) => {
      cast = new Cast((method) => { calls.push(method); return Promise.resolve({}); }, ended);
      cast.location(new URL(command.url), 'Example');
      return Promise.resolve({ run: () => Promise.resolve({ text: 'ok' }), watch: (socket) => { watcher = socket; cast.watch(socket); }, stop: () => { cast.close(); return Promise.resolve(); } });
    },
  });
  server = await serve((_req, res) => { res.writeHead(404).end(); });
  attachTerminalSockets(server.server, undefined, browserSockets(browsers));
  await browsers.run(actor, command);
});

afterEach(async () => {
  await browsers.stop();
  await server.close();
});

async function issue(expiresAt = Date.now() + 60_000): Promise<string> {
  const { path } = await browsers.mint({ act: 'watch', chat: actor.chat, user: 'user_01BOB', expiresAt }, 'ticket', id);
  return server.base.replace(/^http/, 'ws') + path;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const messages: string[] = [];
  const closed = new Promise<number>((resolve) => { ws.onclose = (event) => { resolve(event.code); }; });
  ws.onmessage = ({ data }) => { messages.push(typeof data === 'string' ? data : Buffer.from(data).toString()); };
  return { ws, closed, messages };
}

const queued = (bytes: number): void => { Object.defineProperty(watcher, 'bufferedAmount', { configurable: true, value: bytes }); };

const frame = (text: string): void => { cast.frame({ sessionId: 1, data: Buffer.from(text).toString('base64') }); };

test('only one unacknowledged frame per watcher, no backlog and no control channel', async () => {
  const first = connect(await issue());
  await until(() => first.messages.length === 1);
  expect(JSON.parse(first.messages[0] ?? '')).toEqual({ title: 'Example', url: 'https://example.com/path' });
  frame('one');
  await until(() => first.messages.includes('one'));
  frame('two');
  frame('three');
  const second = connect(await issue());
  await until(() => second.messages.includes('three'));
  expect(first.messages.slice(1)).toEqual(['one']);
  first.ws.send('ok');
  await until(() => first.messages.includes('three'));
  expect(first.messages.slice(1)).toEqual(['one', 'three']);
  expect(calls).toEqual(['Page.startScreencast', ...Array<string>(3).fill('Page.screencastFrameAck')]);
  first.ws.send('click');
  expect(await first.closed).toBe(1008);
  expect(calls).not.toContain('Page.stopScreencast');
  second.ws.send(Buffer.from('ok'));
  expect(await second.closed).toBe(1008);
  await until(() => calls.includes('Page.stopScreencast'));
  const reconnect = connect(await issue());
  await until(() => reconnect.messages.length === 1);
  await tick();
  expect(reconnect.messages).toHaveLength(1);
  await browsers.close(actor.chat);
  expect(await reconnect.closed).toBe(1000);
});

const cursor = (kind: string, x: number, y: number): string => JSON.stringify({ cursor: { kind, x, y, width: 1280, height: 800 } });

test('the cursor waits just long enough to be seen moving, and a late viewer gets where it is, not an old click', async () => {
  const timed = async (kind: 'move' | 'click', x: number): Promise<number> => {
    const start = performance.now();
    await cast.point(kind, { x, y: 20 });
    return performance.now() - start;
  };
  expect(await timed('move', 10)).toBeLessThan(100);
  const first = connect(await issue());
  await until(() => first.messages.length === 2);
  expect(first.messages[1]).toBe(cursor('move', 10, 20));
  const moved = await timed('move', 30);
  expect(moved).toBeGreaterThan(150);
  expect(moved).toBeLessThan(400);
  expect(await timed('click', 30)).toBeLessThan(100);
  await until(() => first.messages.length === 4);
  expect(first.messages.slice(2)).toEqual([cursor('move', 30, 20), cursor('click', 30, 20)]);
  const late = connect(await issue());
  await until(() => late.messages.length === 2);
  expect(late.messages[1]).toBe(cursor('move', 30, 20));
  late.ws.close();
  first.ws.close();
});

test('a viewer still receiving a picture gets just the newest cursor once it is ready', async () => {
  const viewer = connect(await issue());
  await until(() => viewer.messages.length === 1);
  frame('picture');
  queued(2_200_000);
  await Promise.all([cast.point('move', { x: 10, y: 20 }), cast.point('click', { x: 30, y: 40 })]);
  await until(() => viewer.messages.length > 1);
  expect(viewer.messages.slice(1)).toEqual(['picture']);
  queued(0);
  viewer.ws.send('ok');
  await until(() => viewer.messages.length > 2);
  await tick();
  expect(viewer.messages.slice(2)).toEqual([cursor('click', 30, 40)]);
  viewer.ws.close();
});

test('a browser using the URL as the title does not expose its query or fragment', async () => {
  cast.location(new URL(command.url), command.url);
  const viewer = connect(await issue());
  await until(() => viewer.messages.length === 1);
  expect(JSON.parse(viewer.messages[0] ?? '')).toEqual({ title: 'example.com', url: 'https://example.com/path' });
  viewer.ws.close();
});

test('membership is rechecked before even the title, then periodically on open sockets', async () => {
  const url = await issue();
  access = false;
  const denied = connect(url);
  expect(await denied.closed).toBe(4003);
  expect(denied.messages).toEqual([]);
  expect(calls).toEqual([]);
  await expect(issue()).rejects.toThrow('access');
  access = true;
  const shown = connect(await issue());
  await until(() => shown.messages.length === 1);
  access = false;
  expect(await shown.closed).toBe(4003);
  expect(id).not.toBeNull();
});

test('the viewer must renew and a grant for a closed session cannot follow the next browser', async () => {
  const url = await issue();
  const old = new URL(url).pathname.split('/').at(-1) ?? '';
  await expect(issue(Date.now() - 1)).rejects.toThrow('access');
  const viewer = connect(await issue(Date.now() + 500));
  expect(await viewer.closed).toBe(4001);
  await browsers.close(actor.chat);
  await browsers.run(actor, command);
  expect(browsers.take(old)).toBeNull();
});
