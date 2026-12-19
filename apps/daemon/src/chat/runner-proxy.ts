import { lookup as dnsLookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { errMsg, log } from '@metro-labs/core/log';
import { RUNNER_PROXY_PORT } from '@metro-labs/core/runner-link';
import { publicConnectorAddress } from '@metro-labs/http/connector-public-url';
import { readRunnerKey } from '../agents/runner-key.js';
import { answer, judgeHead, readHead, RUNNER_PROXY_HOSTS, type ProxyHead } from './runner-proxy-head.js';
import { RUNNER_URL_FILE } from './runner-spawner.js';
import { Tunnel } from './runner-tunnel.js';

const HEAD_MS = 10_000;
const SETUP_MS = 10_000;
const IDLE_MS = 5 * 60_000;
const TUNNELS_MAX = 64;
const UPSTREAM_PORT = 443;

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface RunnerProxyDeps {
  key: string;
  hostname?: string;
  hosts?: ReadonlySet<string>;
  lookup?: (host: string) => Promise<ResolvedAddress[]>;
  connect?: (address: string, port: number) => Socket;
  tunnelsMax?: number;
}

export interface RunnerProxy {
  port: number;
  stop: () => Promise<void>;
}

class SetupTimeout extends Error {
  constructor() {
    super('the host did not answer in time');
  }
}

function runnerProxyPort(): number {
  const port = Number(process.env.METRO_RUNNER_PROXY_PORT);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : RUNNER_PROXY_PORT;
}

const lookupAll = (host: string): Promise<ResolvedAddress[]> => dnsLookup(host, { all: true });
const connectTo = (address: string, port: number): Socket => createConnection({ host: address, port, allowHalfOpen: true });
const ipv4First = (addresses: ResolvedAddress[]): ResolvedAddress[] => [...addresses].sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1));

function refuse(client: Socket, status: number): void {
  if (client.destroyed) return;
  client.end(answer(status), () => {
    client.destroy();
  });
}

function withDeadline<T>(work: Promise<T>, until: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new SetupTimeout());
    }, Math.max(0, until - Date.now()));
  });
  return Promise.race([work, late]).finally(() => {
    clearTimeout(timer);
  });
}

class ProxyServer {
  private readonly sockets = new Set<Socket>();
  private live = 0;

  constructor(private readonly deps: Required<Omit<RunnerProxyDeps, 'hostname'>>) {}

  accept(client: Socket): void {
    this.track(client);
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      client.destroy();
    }, HEAD_MS);
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      const read = readHead(buffer);
      if (read.state === 'more') return;
      clearTimeout(timer);
      client.off('data', onData);
      client.pause();
      if (read.state === 'over') client.destroy();
      else this.decide(client, read.head, read.rest);
    };
    client.on('data', onData);
    client.on('close', () => {
      clearTimeout(timer);
    });
  }

  async stop(server: Server): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => {
      server.close((err) => {
        if (err) log.warn({ err: errMsg(err) }, 'runner proxy: the server did not close cleanly');
        resolve();
      });
    });
  }

  private track(socket: Socket): void {
    this.sockets.add(socket);
    socket.on('error', () => {
      socket.destroy();
    });
    socket.on('close', () => {
      this.sockets.delete(socket);
    });
  }

  private decide(client: Socket, head: ProxyHead | null, rest: Buffer): void {
    const verdict = judgeHead(head, this.deps.key, this.deps.hosts);
    if (!verdict.ok) {
      if (verdict.refused) log.warn(verdict.refused, 'runner proxy: refused a tunnel that is not to an allowed Google host on port 443');
      refuse(client, verdict.status);
      return;
    }
    if (this.live >= this.deps.tunnelsMax) {
      refuse(client, 503);
      return;
    }
    this.live += 1;
    client.once('close', () => {
      this.live -= 1;
    });
    this.open(client, verdict.host, rest).catch((err: unknown) => {
      log.info({ host: verdict.host, err: errMsg(err) }, 'runner proxy: could not reach the host');
      refuse(client, err instanceof SetupTimeout ? 504 : 502);
    });
  }

  private async open(client: Socket, host: string, rest: Buffer): Promise<void> {
    const until = Date.now() + SETUP_MS;
    const addresses = await withDeadline(this.deps.lookup(host), until);
    if (addresses.length === 0 || !addresses.every(({ address, family }) => publicConnectorAddress(address, family))) {
      log.warn({ host }, 'runner proxy: refused a tunnel whose host resolves to an address that is not public');
      refuse(client, 403);
      return;
    }
    const upstream = await this.connectFirst(ipv4First(addresses), until);
    if (client.destroyed) {
      upstream.destroy();
      return;
    }
    new Tunnel(client, upstream, host, IDLE_MS).start(rest);
  }

  private async connectFirst(addresses: ResolvedAddress[], until: number): Promise<Socket> {
    let last = new Error('the host has no address');
    for (const { address } of addresses) {
      try {
        return await this.connectOne(address, until);
      } catch (err) {
        if (err instanceof SetupTimeout) throw err;
        last = err instanceof Error ? err : new Error(errMsg(err));
      }
    }
    throw last;
  }

  private connectOne(address: string, until: number): Promise<Socket> {
    const socket = this.deps.connect(address, UPSTREAM_PORT);
    this.track(socket);
    return new Promise<Socket>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new SetupTimeout());
      }, Math.max(0, until - Date.now()));
      const failed = (err: Error): void => {
        clearTimeout(timer);
        reject(err);
      };
      const closed = (): void => {
        failed(new Error('the host closed the connection'));
      };
      socket.once('error', failed);
      socket.once('close', closed);
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.off('error', failed);
        socket.off('close', closed);
        resolve(socket);
      });
    });
  }
}

export async function startRunnerProxy(deps: RunnerProxyDeps): Promise<RunnerProxy> {
  const proxy = new ProxyServer({ key: deps.key, hosts: deps.hosts ?? RUNNER_PROXY_HOSTS, lookup: deps.lookup ?? lookupAll, connect: deps.connect ?? connectTo, tunnelsMax: deps.tunnelsMax ?? TUNNELS_MAX });
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    proxy.accept(socket);
  });
  const port = runnerProxyPort();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, deps.hostname ?? '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', (err) => {
    log.warn({ err: errMsg(err) }, 'runner proxy: server error');
  });
  return { port, stop: () => proxy.stop(server) };
}

export async function startLinkedRunnerProxy(dir: string, urlFile = RUNNER_URL_FILE): Promise<RunnerProxy | null> {
  if (!existsSync(urlFile)) return null;
  const key = readRunnerKey(dir);
  if (key === null) {
    log.warn('runner proxy: this agent has a runner link but no runner key, so the runner cannot reach Google');
    return null;
  }
  try {
    const proxy = await startRunnerProxy({ key });
    log.info({ port: proxy.port }, 'runner proxy: listening for the runner');
    return proxy;
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'runner proxy: could not listen, so the runner cannot reach Google');
    return null;
  }
}
