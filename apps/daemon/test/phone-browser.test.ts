import { afterEach, beforeEach, expect, test } from 'bun:test';
import { isRecord } from '@metro-labs/core/is-record';
import { jpegOf } from '../src/browser/jpeg.ts';
import { Phones } from '../src/browser/phones.ts';
import { phoneSockets } from '../src/browser/socket.ts';
import { attachTerminalSockets } from '../src/terminal/socket.ts';
import { until } from './chat-rig.ts';
import { serve, type Served } from './serve.ts';

const CHAT = 'chat0000001';
const ALICE = 'user_01ALICE';
const BOB = 'user_01BOB';
const actor = { chat: CHAT, stream: 'stream00001', by: ALICE };
const snapshot = { action: 'snapshot' as const };
const JPEG = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108003200640301220002110103110100', 'hex'), Buffer.alloc(120), Buffer.from('ffd9', 'hex')]).toString('base64');
const DONE = { ok: true, text: 'Done.' };

let writers: Set<string>;
let phones: Phones;
let server: Served;

beforeEach(async () => {
  writers = new Set([ALICE, BOB]);
  phones = new Phones({ allowed: (_chat, { by }) => Promise.resolve(writers.has(by)), checkMs: 60, quietMs: 250, comingMs: 80 });
  server = await serve((_req, res) => { res.writeHead(404).end(); });
  attachTerminalSockets(server.server, undefined, phoneSockets(phones));
});
afterEach(async () => { phones.stop(); await server.close(); });

const ticket = (over = {}): Parameters<Phones['mint']>[0] => ({ act: 'view', chat: CHAT, user: ALICE, ...over });

async function phone(over = {}, answer: (command: unknown) => Record<string, unknown> | null = () => DONE) {
  const { path } = await phones.mint(ticket(over));
  const ws = new WebSocket(server.base.replace(/^http/, 'ws') + path);
  const got: unknown[] = [];
  const closed = new Promise<number>((resolve) => { ws.onclose = ({ code }) => { resolve(code); }; });
  ws.onmessage = ({ data }) => {
    const asked: unknown = JSON.parse(String(data));
    if (!isRecord(asked)) return;
    got.push(asked.command);
    const said = answer(asked.command);
    if (said !== null) ws.send(JSON.stringify({ id: asked.id, ...said }));
  };
  await new Promise((resolve) => { ws.onopen = resolve; });
  await Bun.sleep(20);
  return { ws, got, closed, path };
}
const ask = (over = {}, command: Parameters<Phones['run']>[1] = snapshot): ReturnType<Phones['run']> => phones.run({ ...actor, ...over }, command);

test('only the phone of the member whose turn runs is driven, in that chat alone', async () => {
  await expect(ask()).rejects.toThrow('not open in this chat for the person you are answering. It opens by itself when they have this chat open in the Metro app');
  const { got, path } = await phone();
  expect(await ask()).toEqual({ text: 'Done.' });
  expect(got).toEqual([snapshot]);
  for (const other of [{ by: BOB }, { chat: 'chat0000002' }]) await expect(ask(other)).rejects.toThrow('not open in this chat');
  expect(got).toHaveLength(1);
  expect(phones.take(path.split('/').at(-1) ?? '')).toBeNull();
});

test('a guest, a reader, a send ticket and a person who cannot write get no ticket', async () => {
  for (const over of [{ guest: true }, { act: 'watch' }, { act: 'send' }, { user: 'user_01CAROL' }]) await expect(phones.mint(ticket(over))).rejects.toThrow('Only a member who can write');
});

test('write access is checked at the connection, while it lasts and before each action', async () => {
  const { path } = await phones.mint(ticket());
  writers.delete(ALICE);
  const late = new WebSocket(server.base.replace(/^http/, 'ws') + path);
  expect(await new Promise((resolve) => { late.onclose = ({ code }) => { resolve(code); }; })).toBe(4003);
  writers.add(ALICE);
  const { closed, got } = await phone();
  writers.delete(ALICE);
  await expect(ask()).rejects.toThrow();
  expect(await closed).toBe(4003);
  expect(got).toEqual([]);
  writers.add(ALICE);
  const idle = await phone();
  writers.delete(ALICE);
  expect(await idle.closed).toBe(4003);
});

test('a newer phone replaces the older one and fails what it was doing', async () => {
  const old = await phone({}, () => null);
  const pending = ask();
  pending.catch(() => undefined);
  await until(() => old.got.length === 1);
  await expect(ask()).rejects.toThrow('previous phone browser action');
  const next = await phone();
  await expect(pending).rejects.toThrow('Another phone opened');
  expect(await old.closed).toBe(4001);
  expect(await ask()).toEqual({ text: 'Done.' });
  expect(next.got).toHaveLength(1);
});

test('a phone that leaves, is stopped or stays silent fails the call at once and says what to do', async () => {
  for (const [code, why] of [[1000, 'The phone went away'], [4000, 'The person stopped the phone browser']] as const) {
    const { ws, got } = await phone({}, () => null);
    const pending = ask();
    pending.catch(() => undefined);
    await until(() => got.length === 1);
    ws.close(code);
    await expect(pending).rejects.toThrow(why);
    await expect(ask()).rejects.toThrow(code === 4000 ? 'The person stopped' : 'not open in this chat');
  }
  await phone({}, () => null);
  await expect(ask()).rejects.toThrow('did not answer in time');
});

test('a call waits for the phone that opens, and Stop holds for the same message only', async () => {
  const early = ask({ turn: 'm1' });
  const { ws, closed } = await phone();
  expect(await early).toEqual({ text: 'Done.' });
  ws.close(4000);
  await closed;
  await until(() => ws.readyState === WebSocket.CLOSED);
  await Bun.sleep(20);
  await expect(ask({ turn: 'm1' })).rejects.toThrow('The person stopped');
  const next = ask({ turn: 'm2' });
  await phone();
  expect(await next).toEqual({ text: 'Done.' });
});

test('a closed phone browser is closed at once, before the phone has left, and one tab or a failed close is not', async () => {
  let said = { ...DONE, ok: false };
  const { ws, got, closed } = await phone({}, () => said);
  await ask({}, { action: 'close' });
  said = DONE;
  await ask({}, { action: 'close', tab: 't1' });
  await ask();
  await ask({}, { action: 'batch', steps: [snapshot, { action: 'close' }] });
  await expect(ask()).rejects.toThrow('not open in this chat');
  expect(got).toHaveLength(4);
  expect(ws.readyState).toBe(WebSocket.OPEN);
  ws.close();
  await closed;
});

test('a phone waiting for the person keeps the call open', async () => {
  const { ws, got } = await phone({}, () => null);
  const pending = ask();
  await until(() => got.length === 1);
  for (let i = 0; i < 4; i += 1) { await Bun.sleep(100); ws.send(JSON.stringify({ id: 1, busy: true })); }
  ws.send(JSON.stringify({ id: 1, ok: false, text: 'The person said no.' }));
  expect(await pending).toEqual({ text: 'The person said no.', failed: true });
});

test('a picture passes only when it was asked for and is a real JPEG of a sane size', async () => {
  let image: unknown = JPEG;
  await phone({}, () => ({ ...DONE, image }));
  expect(await ask({}, { action: 'screenshot' })).toEqual({ text: 'Done.', image: JPEG });
  expect(await ask({}, { action: 'batch', steps: [snapshot, { action: 'screenshot' }] })).toEqual({ text: 'Done.', image: JPEG });
  await expect(ask()).rejects.toThrow('cannot use');
  for (const wrong of [Buffer.from('<svg/>'.repeat(40)).toString('base64'), JPEG.slice(0, -8), 'not base64!']) {
    image = wrong;
    await expect(ask({}, { action: 'screenshot' })).rejects.toThrow('cannot use');
  }
  expect(jpegOf(JPEG)).toEqual({ width: 100, height: 50 });
});

test('an answer for another call is ignored, and a broken or oversized one fails the call', async () => {
  const { ws, got } = await phone({}, () => null);
  const first = ask();
  await until(() => got.length === 1);
  ws.send(JSON.stringify({ id: 99, ...DONE, text: 'forged' }));
  ws.send(JSON.stringify({ id: 1, ...DONE }));
  expect(await first).toEqual({ text: 'Done.' });
  for (const [i, said] of ['noise', JSON.stringify({ id: 3, ok: true, text: 'a'.repeat(400_000) })].entries()) {
    const next = ask();
    next.catch(() => undefined);
    await until(() => got.length === i + 2);
    ws.send(said);
    await expect(next).rejects.toThrow('cannot use');
  }
});
