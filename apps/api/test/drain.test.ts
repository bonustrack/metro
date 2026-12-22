import { describe, expect, test } from 'bun:test';
import { createServer, request, type Server } from 'node:http';
import { Drain } from '../src/drain.ts';

const PORT = 24871;

function served(slow: Promise<void>): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === '/slow') {
      slow.then(() => { res.end('done'); }, () => { res.end('failed'); });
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

describe('an api copy asked to stop', () => {
  test('it keeps serving while the proxy learns it is stopping, lets a running request finish, then exits', async () => {
    let finish = (): void => undefined;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const server = await served(slow);
    const exits: number[] = [];
    const drain = new Drain(server, (code) => { exits.push(code); }, { noticeMs: 50, finishMs: 2_000 });
    const running = get('/slow');
    await new Promise((resolve) => setTimeout(resolve, 20));
    drain.start();
    drain.start();
    expect(drain.draining).toBe(true);
    expect(await get('/fast')).toBe('ok');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(exits).toEqual([]);
    finish();
    expect(await running).toBe('done');
    for (let tries = 0; tries < 40 && exits.length === 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(exits).toEqual([0]);
    expect(server.listening).toBe(false);
  });
});
