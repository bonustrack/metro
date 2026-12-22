import { describe, expect, test } from 'bun:test';
import { createServer, request, type ClientRequest, type Server, type ServerResponse } from 'node:http';
import { Drain, type DrainTimes } from '../src/drain.ts';

const PORT = 24871;

interface Rig {
  server: Server;
  drain: Drain;
  exits: number[];
  streams: ServerResponse[];
  endings: () => number;
}

function rig(port: number, slow: Promise<void>, times: DrainTimes): Promise<Rig> {
  const streams: ServerResponse[] = [];
  const exits: number[] = [];
  let endings = 0;
  const server = createServer();
  const drain = new Drain(server, (code) => { exits.push(code); }, () => {
    endings += 1;
    for (const stream of streams) stream.end();
  }, times);
  server.on('request', (req, res) => {
    drain.track(res);
    if (req.url === '/slow') {
      slow.then(() => { res.end('done'); }, () => { res.end('failed'); });
      return;
    }
    if (req.url === '/live') {
      res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');
      streams.push(res);
      return;
    }
    if (req.url === '/stuck') return;
    res.end('ok');
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => { resolve({ server, drain, exits, streams, endings: () => endings }); }));
}

function get(port: number, path: string, sent: (req: ClientRequest) => void = () => undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
      res.on('end', () => { resolve(body); });
    });
    req.on('error', reject).end();
    sent(req);
  });
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function exited(exits: number[], ms: number): Promise<void> {
  for (let waited = 0; waited < ms && exits.length === 0; waited += 25) await pause(25);
}

describe('an api copy asked to stop', () => {
  test('it keeps serving while the proxy learns it is stopping, lets a running request finish, ends the live streams, then exits from its own timer', async () => {
    let finish = (): void => undefined;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const { server, drain, exits, endings } = await rig(PORT, slow, { noticeMs: 50, finishMs: 5_000 });
    const running = get(PORT, '/slow');
    const live = get(PORT, '/live');
    await pause(20);
    drain.start();
    drain.start();
    expect(drain.draining).toBe(true);
    expect(await get(PORT, '/fast')).toBe('ok');
    expect(endings()).toBe(0);
    await pause(150);
    expect(endings()).toBe(1);
    expect(await live).toBe(': open\n\n');
    expect(server.listening).toBe(false);
    expect(exits).toEqual([]);
    const finished = Date.now();
    finish();
    expect(await running).toBe('done');
    await exited(exits, 1_000);
    expect(exits).toEqual([0]);
    expect(Date.now() - finished).toBeLessThan(1_000);
    await pause(250);
    expect(exits).toEqual([0]);
    expect(endings()).toBe(1);
  });

  test('a request its client gave up on counts as finished, and one that never ends lets the copy exit once the limit has passed', async () => {
    const gone = await rig(PORT + 1, Promise.resolve(), { noticeMs: 50, finishMs: 5_000 });
    let held: ClientRequest | null = null;
    get(PORT + 1, '/stuck', (req) => { held = req; }).catch(() => undefined);
    await pause(30);
    gone.drain.start();
    await pause(100);
    expect(gone.exits).toEqual([]);
    const left = Date.now();
    (held as ClientRequest | null)?.destroy();
    await exited(gone.exits, 1_000);
    expect(gone.exits).toEqual([0]);
    expect(Date.now() - left).toBeLessThan(1_000);

    const stuck = await rig(PORT + 2, Promise.resolve(), { noticeMs: 50, finishMs: 300 });
    get(PORT + 2, '/stuck').catch(() => undefined);
    await pause(30);
    const asked = Date.now();
    stuck.drain.start();
    await exited(stuck.exits, 2_000);
    expect(stuck.exits).toEqual([0]);
    expect(Date.now() - asked).toBeGreaterThanOrEqual(340);
    stuck.server.closeAllConnections();
  });
});
