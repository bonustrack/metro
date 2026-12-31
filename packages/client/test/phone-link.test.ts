import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ServerWebSocket } from 'bun';
import { PhoneLink, type LinkState } from '../src/phone/link.js';
import type { PhoneResult } from '../src/phone/phone.js';

const states: string[] = [];
const heard: unknown[] = [];
const codes: number[] = [];
let sockets: ServerWebSocket[] = [];
let server: ReturnType<typeof Bun.serve>;
let link: PhoneLink;
let refused = false;
let urls = 0;
let result: PhoneResult = { ok: true, text: 'Done.' };

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !done(); i += 1) await Bun.sleep(10);
  expect(done()).toBe(true);
}
const say = (value: unknown): void => { sockets.at(-1)?.send(typeof value === 'string' ? value : JSON.stringify(value)); };

beforeEach(() => {
  for (const list of [states, heard, codes]) list.length = 0;
  sockets = [];
  refused = false;
  urls = 0;
  result = { ok: true, text: 'Done.' };
  server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: (request, on) => (on.upgrade(request) ? undefined : new Response('no', { status: 400 })),
    websocket: {
      open: (socket) => { sockets.push(socket); },
      message: (_socket, data) => { heard.push(JSON.parse(String(data))); },
      close: (_socket, code) => { codes.push(code); },
    },
  });
  link = new PhoneLink({
    url: () => { urls += 1; return refused ? Promise.reject(new Error('403')) : Promise.resolve(`ws://127.0.0.1:${String(server.port)}/`); },
    refused: () => refused,
    run: () => Promise.resolve(result),
    changed: (state: LinkState, why) => { states.push(why === '' ? state : `${state}: ${why}`); },
  });
});
afterEach(async () => { link.end('test'); await server.stop(true); });

test('the phone answers each command with its id, says when it does not know one, and closes on noise', async () => {
  link.connect();
  link.connect();
  await until(() => sockets.length === 1);
  say({ id: 7, command: { action: 'snapshot' } });
  await until(() => heard.length === 1);
  expect(heard).toEqual([{ id: 7, ok: true, text: 'Done.' }]);
  expect([...new Set(states)]).toEqual(['connecting', 'on']);
  expect(sockets).toHaveLength(1);
  say({ id: 8, command: { action: 'eval', code: '1' } });
  await until(() => heard.length === 2);
  expect(heard[1]).toEqual({ id: 8, ok: false, text: expect.stringContaining('does not know that action') });
  say('noise');
  await until(() => codes.length === 1);
  expect(heard).toHaveLength(2);
});

test('a lost connection comes back with a new ticket, a replaced or refused phone does not', async () => {
  link.connect();
  await until(() => sockets.length === 1);
  sockets[0]?.close(1012);
  await until(() => sockets.length === 2);
  expect(urls).toBe(2);
  expect(states.slice(2)).toEqual(['connecting: No connection to the agent. Trying again.', 'connecting', 'on']);
  sockets[1]?.close(4001);
  await until(() => states.length === 6);
  expect(states.at(-1)).toStartWith('ended: The phone browser of this chat is open on another phone');
  link.connect();
  await Bun.sleep(50);
  expect(urls).toBe(2);
});

test('a refused ticket ends it, and leaving the app closes the connection until the return', async () => {
  link.connect();
  await until(() => states.includes('on'));
  link.away();
  await until(() => codes.length === 1);
  expect([states.at(-1), codes]).toEqual(['away', [1000]]);
  link.connect();
  await until(() => sockets.length === 2);
  link.away();
  refused = true;
  link.connect();
  await until(() => states.at(-1)?.startsWith('ended') === true);
  expect(sockets).toHaveLength(2);
});

test('Stop tells the box who ended it, and a close by the agent answers first', async () => {
  link.connect();
  await until(() => sockets.length === 1);
  result = { ok: true, text: 'The phone browser is closed.', end: true };
  say({ id: 1, command: { action: 'close' } });
  await until(() => codes.length === 1);
  expect(heard).toEqual([{ id: 1, ok: true, text: 'The phone browser is closed.' }]);
  expect(codes).toEqual([1000]);
  expect(states.at(-1)).toStartWith('ended: The agent is done');
});
