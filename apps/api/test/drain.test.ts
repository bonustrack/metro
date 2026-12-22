import { describe, expect, test } from 'bun:test';
import { createServer, request, type Server, type ServerResponse } from 'node:http';
import { Drain } from '../src/drain.ts';

const PORT = 24871;

function served(slow: Promise<void>, streams: ServerResponse[]): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === '/slow') {
      slow.then(() => { res.end('done'); }, () => { res.end('failed'); });
      return;
    }
    if (req.url === '/live') {
      res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');
      streams.push(res);
      return;
    }
    res.end('ok');
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => { resolve(server); }));
}

const get = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: PORT, path }, (res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
      res.on('end', () => { resolve(body); });
    })
      .on('error', reject)
      .end();
  });

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('an api copy asked to stop', () => {
  test('it keeps serving while the proxy learns it is stopping, lets a running request finish, ends the live streams, then exits', async () => {
    let finish = (): void => undefined;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const streams: ServerResponse[] = [];
    const server = await served(slow, streams);
    const exits: number[] = [];
    let endings = 0;
    const ending = (): void => {
      endings += 1;
      for (const stream of streams) stream.end();
    };
    const drain = new Drain(server, (code) => { exits.push(code); }, ending, { noticeMs: 50, finishMs: 5_000 });
    const running = get('/slow');
    const live = get('/live');
    await pause(20);
    drain.start();
    drain.start();
    expect(drain.draining).toBe(true);
    expect(await get('/fast')).toBe('ok');
    expect(endings).toBe(0);
    await pause(100);
    expect(endings).toBe(1);
    expect(await live).toBe(': open\n\n');
    expect(exits).toEqual([]);
    const finished = Date.now();
    finish();
    expect(await running).toBe('done');
    for (let tries = 0; tries < 40 && exits.length === 0; tries += 1) await pause(25);
    expect(exits).toEqual([0]);
    expect(Date.now() - finished).toBeLessThan(1_000);
    expect(server.listening).toBe(false);
    expect(endings).toBe(1);
  });
});
