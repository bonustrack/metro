import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { startLinkedRunnerProxy, startRunnerProxy, type ResolvedAddress, type RunnerProxy, type RunnerProxyDeps } from '../src/chat/runner-proxy.ts';

const KEY = `mrk_${'proxy-test-key-'.padEnd(43, '0')}`;
const HOST = 'oauth2.googleapis.com';
const PUBLIC: ResolvedAddress[] = [{ address: '142.250.180.10', family: 4 }];
const DIR = mkdtempSync(join(tmpdir(), 'metro-runner-proxy-'));
let nextPort = 10000 + Math.floor(Math.random() * 19000);
let echo: Server;
let echoPort = 0;
const proxies: RunnerProxy[] = [];
const clients: Socket[] = [];
let connected: string[] = [];

const auth = (key: string): string => `Proxy-Authorization: Basic ${Buffer.from(`runner:${key}`).toString('base64')}`;
const head = (...lines: string[]): string => `${lines.join('\r\n')}\r\n\r\n`;
const connectHead = (target: string, ...more: string[]): string => head(`CONNECT ${target} HTTP/1.1`, `Host: ${target}`, ...more);
const statusOf = (text: string): number => Number(/^HTTP\/1\.1 (\d{3}) /.exec(text)?.[1] ?? 0);

async function start(over: Partial<RunnerProxyDeps> = {}): Promise<RunnerProxy> {
  process.env.METRO_RUNNER_PROXY_PORT = String(nextPort++);
  const proxy = await startRunnerProxy({
    key: KEY,
    hostname: '127.0.0.1',
    lookup: () => Promise.resolve(PUBLIC),
    connect: (address, port) => {
      connected.push(`${address}:${String(port)}`);
      return createConnection({ host: '127.0.0.1', port: echoPort });
    },
    ...over,
  });
  proxies.push(proxy);
  return proxy;
}

class Client {
  readonly socket: Socket;
  readonly closed: Promise<void>;
  private got = Buffer.alloc(0);

  constructor(port: number) {
    this.socket = createConnection({ host: '127.0.0.1', port });
    clients.push(this.socket);
    this.socket.on('data', (chunk: Buffer) => {
      this.got = Buffer.concat([this.got, chunk]);
    });
    this.socket.on('error', () => {
      this.socket.destroy();
    });
    this.closed = new Promise((resolve) => {
      this.socket.on('close', () => {
        resolve();
      });
    });
  }

  text(): string {
    return this.got.toString('latin1');
  }

  async until(done: (text: string) => boolean, ms = 3000): Promise<string> {
    const end = Date.now() + ms;
    while (!done(this.text())) {
      if (Date.now() > end) throw new Error(`timed out, got ${JSON.stringify(this.text())}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return this.text();
  }
}

async function ask(proxy: RunnerProxy, text: string): Promise<{ status: number; text: string }> {
  const client = new Client(proxy.port);
  client.socket.write(text);
  const got = await client.until((seen) => seen.includes('\r\n\r\n'));
  await client.closed;
  return { status: statusOf(got), text: got };
}

beforeAll(async () => {
  echo = createServer((socket) => {
    socket.on('error', () => {
      socket.destroy();
    });
    socket.pipe(socket);
  });
  await new Promise<void>((resolve) => {
    echo.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = echo.address();
  echoPort = typeof address === 'object' && address !== null ? address.port : 0;
});

afterEach(async () => {
  for (const socket of clients.splice(0)) socket.destroy();
  for (const proxy of proxies.splice(0)) await proxy.stop();
  connected = [];
});

afterAll(() => {
  echo.close();
  delete process.env.METRO_RUNNER_PROXY_PORT;
  rmSync(DIR, { recursive: true, force: true });
});

describe('runner proxy credentials', () => {
  test('a request without the runner key gets 407 with a Basic challenge', async () => {
    const proxy = await start();
    const { status, text } = await ask(proxy, connectHead(`${HOST}:443`));
    expect(status).toBe(407);
    expect(text).toContain('Proxy-Authenticate: Basic realm="metro-runner"');
    expect(connected).toEqual([]);
  });

  test('a wrong key gets 407, whatever its length', async () => {
    const proxy = await start();
    const sameLength = `mrk_${'x'.repeat(43)}`;
    expect((await ask(proxy, connectHead(`${HOST}:443`, auth(sameLength)))).status).toBe(407);
    expect((await ask(proxy, connectHead(`${HOST}:443`, auth('short')))).status).toBe(407);
    expect((await ask(proxy, connectHead(`${HOST}:443`, `Proxy-Authorization: Bearer ${KEY}`))).status).toBe(407);
    expect(connected).toEqual([]);
  });

  test('a request that came through a proxy gets 403, even with the key', async () => {
    const proxy = await start();
    expect((await ask(proxy, connectHead(`${HOST}:443`, auth(KEY), 'X-Forwarded-For: 203.0.113.9'))).status).toBe(403);
    expect((await ask(proxy, connectHead(`${HOST}:443`, auth(KEY), 'x-forwarded-host: example.com'))).status).toBe(403);
    expect(connected).toEqual([]);
  });
});

describe('runner proxy targets', () => {
  test('GET is refused with 403', async () => {
    const proxy = await start();
    const { status } = await ask(proxy, head(`GET http://${HOST}/ HTTP/1.1`, `Host: ${HOST}`, auth(KEY)));
    expect(status).toBe(403);
    expect(connected).toEqual([]);
  });

  test('a host off the list is refused with 403 and one warn line naming only its host and port', async () => {
    const proxy = await start();
    const warn = spyOn(log, 'warn');
    try {
      expect((await ask(proxy, connectHead('example.com:443', auth(KEY)))).status).toBe(403);
      const proxyWarns = warn.mock.calls.filter((call) => typeof call[1] === 'string' && call[1].startsWith('runner proxy:'));
      expect(proxyWarns).toHaveLength(1);
      expect(proxyWarns[0]?.[0]).toEqual({ host: 'example.com', port: '443' });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(KEY);
    } finally {
      warn.mockRestore();
    }
    expect(connected).toEqual([]);
  });

  test('port 80 on an allowed host is refused with 403', async () => {
    const proxy = await start();
    expect((await ask(proxy, connectHead(`${HOST}:80`, auth(KEY)))).status).toBe(403);
    expect(connected).toEqual([]);
  });

  for (const address of [
    { address: '127.0.0.1', family: 4 },
    { address: '10.1.2.3', family: 4 },
    { address: '169.254.169.254', family: 4 },
    { address: '::1', family: 6 },
  ]) {
    test(`a name that resolves to ${address.address} is refused with 403`, async () => {
      const proxy = await start({ lookup: () => Promise.resolve([...PUBLIC, address]) });
      expect((await ask(proxy, connectHead(`${HOST}:443`, auth(KEY)))).status).toBe(403);
      expect(connected).toEqual([]);
    });
  }

  test('a head longer than 8 KiB is closed without an answer', async () => {
    const proxy = await start();
    const client = new Client(proxy.port);
    client.socket.write(`CONNECT ${HOST}:443 HTTP/1.1\r\nX-Pad: ${'a'.repeat(9000)}`);
    await client.closed;
    expect(client.text()).toBe('');
  });
});

describe('runner proxy tunnels', () => {
  test('a tunnel to an allowed name carries bytes both ways, the bytes after the head included', async () => {
    const proxy = await start();
    const info = spyOn(log, 'info');
    try {
      const client = new Client(proxy.port);
      client.socket.write(`${connectHead(`${HOST}:443`, auth(KEY))}hello`);
      await client.until((text) => text === 'HTTP/1.1 200 Connection Established\r\n\r\nhello');
      client.socket.write(' world');
      await client.until((text) => text.endsWith('hello world'));
      client.socket.end();
      await client.closed;
      const until = Date.now() + 3000;
      while (!info.mock.calls.some((call) => call[1] === 'runner proxy: tunnel closed') && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
      const line = info.mock.calls.find((call) => call[1] === 'runner proxy: tunnel closed');
      expect(line?.[0]).toMatchObject({ host: HOST, bytesOut: 11, bytesIn: 11 });
      expect(typeof (line?.[0] as { ms?: unknown } | undefined)?.ms).toBe('number');
      expect(JSON.stringify(info.mock.calls)).not.toContain(KEY);
      expect(JSON.stringify(info.mock.calls)).not.toContain('hello');
    } finally {
      info.mockRestore();
    }
    expect(connected).toEqual(['142.250.180.10:443']);
  });

  test('bytes the runner sends before the tunnel opens are forwarded', async () => {
    const proxy = await start({ lookup: () => new Promise((resolve) => setTimeout(() => { resolve(PUBLIC); }, 50)) });
    const client = new Client(proxy.port);
    client.socket.write(connectHead(`${HOST}:443`, auth(KEY)));
    await new Promise((resolve) => setTimeout(resolve, 10));
    client.socket.write('early');
    await client.until((text) => text === 'HTTP/1.1 200 Connection Established\r\n\r\nearly');
  });

  test('an IPv4 address is tried first, and the next address when it refuses', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => { closed.listen(0, '127.0.0.1', () => { resolve(); }); });
    const address = closed.address();
    const closedPort = typeof address === 'object' && address !== null ? address.port : 0;
    await new Promise<void>((resolve) => { closed.close(() => { resolve(); }); });
    const tried: string[] = [];
    const proxy = await start({
      lookup: () => Promise.resolve([{ address: '2a00:1450:4001:80b::200a', family: 6 }, ...PUBLIC]),
      connect: (to) => {
        tried.push(to);
        return createConnection({ host: '127.0.0.1', port: to === PUBLIC[0]?.address ? closedPort : echoPort });
      },
    });
    const client = new Client(proxy.port);
    client.socket.write(`${connectHead(`${HOST}:443`, auth(KEY))}ping`);
    await client.until((text) => text.endsWith('\r\n\r\nping'));
    expect(tried).toEqual(['142.250.180.10', '2a00:1450:4001:80b::200a']);
  });

  test('a host that cannot be reached gets 502', async () => {
    const proxy = await start({ lookup: () => Promise.reject(new Error('getaddrinfo ENOTFOUND')) });
    expect((await ask(proxy, connectHead(`${HOST}:443`, auth(KEY)))).status).toBe(502);
  });

  test('a tunnel beyond the cap gets 503', async () => {
    const proxy = await start({ tunnelsMax: 1 });
    const first = new Client(proxy.port);
    first.socket.write(connectHead(`${HOST}:443`, auth(KEY)));
    await first.until((text) => text.startsWith('HTTP/1.1 200 '));
    expect((await ask(proxy, connectHead(`${HOST}:443`, auth(KEY)))).status).toBe(503);
    first.socket.destroy();
    await first.closed;
    const until = Date.now() + 2000;
    let status = 0;
    while (status !== 200 && Date.now() < until) {
      const next = new Client(proxy.port);
      next.socket.write(connectHead(`${HOST}:443`, auth(KEY)));
      status = statusOf(await next.until((text) => text.includes('\r\n\r\n')));
      if (status !== 200) await next.closed;
    }
    expect(status).toBe(200);
  });
});

describe('runner proxy at boot', () => {
  test('it does not start without the runner url file', async () => {
    expect(await startLinkedRunnerProxy(DIR, join(DIR, 'absent-url'))).toBeNull();
  });

  test('it does not start without a runner key', async () => {
    const urlFile = join(DIR, 'metro-runner-url');
    writeFileSync(urlFile, 'http://10.0.0.2:8421\n');
    expect(await startLinkedRunnerProxy(join(DIR, 'no-key'), urlFile)).toBeNull();
  });
});
