import { lookup } from 'node:dns/promises';
import { connect, createServer, isIP, type Socket } from 'node:net';
import { publicLiteral, webHost } from '@metro-labs/core/public-host';

type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

export async function publicAddress(host: string, resolve: Resolver = (name) => lookup(name, { all: true, verbatim: true })): Promise<string> {
  if (!webHost(host)) throw new Error('Not a public destination');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await resolve(host);
  const first = addresses.find((one) => one.family === 4) ?? addresses[0];
  if (!first || addresses.some(({ address, family }) => !publicLiteral(address, family) || !webHost(address))) throw new Error('Not a public address');
  return first.address;
}

interface Target {
  host: string;
  port: number;
}

function addressEnd(bytes: Buffer): number {
  const type = bytes[3];
  if (type === 3) return 5 + bytes.readUInt8(4);
  if (type === 1) return 8;
  if (type === 4) return 20;
  throw new Error('Invalid target');
}

function destination(bytes: Buffer): Target | null {
  if (bytes.length < 5) return null;
  if (!bytes.subarray(0, 3).equals(Buffer.from([5, 1, 0]))) throw new Error('Expected SOCKS5 CONNECT');
  const end = addressEnd(bytes);
  if (bytes.length > end + 2) throw new Error('Invalid target');
  if (bytes.length < end + 2) return null;
  const port = bytes.readUInt16BE(end);
  if (port !== 80 && port !== 443) throw new Error('Only web ports are allowed');
  if (bytes[3] === 3) return { host: bytes.toString('utf8', 5, end), port };
  if (bytes[3] === 1) return { host: bytes.subarray(4, end).join('.'), port };
  return { host: Array.from({ length: 8 }, (_, i) => bytes.readUInt16BE(4 + 2 * i).toString(16)).join(':'), port };
}

function request(socket: Socket): Promise<Target> {
  return new Promise((resolve, reject) => {
    let data = Buffer.alloc(0);
    let greeted = false;
    const read = (chunk: Buffer): void => {
      try {
        data = Buffer.concat([data, chunk]);
        if (!greeted) {
          if (data.length < 3) return;
          if (!data.equals(Buffer.from([5, 1, 0]))) throw new Error('Invalid greeting');
          greeted = true;
          data = Buffer.alloc(0);
          socket.write(Buffer.from([5, 0]));
          return;
        }
        const target = destination(data);
        if (target !== null) {
          socket.pause();
          socket.off('data', read);
          resolve(target);
        }
      } catch {
        reject(new Error('Invalid browser request'));
      }
    };
    socket.on('data', read);
    socket.once('close', () => { reject(new Error('Closed')); });
  });
}

async function forward(socket: Socket): Promise<void> {
  const { host, port } = await request(socket);
  const address = await publicAddress(host);
  if (socket.destroyed) return;
  const remote = connect({ host: address, port });
  socket.on('close', () => { remote.destroy(); });
  remote.on('error', () => { socket.destroy(); });
  remote.on('close', () => { socket.destroy(); });
  remote.on('connect', () => {
    socket.setTimeout(60_000);
    socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
    socket.pipe(remote).pipe(socket);
  });
}

export async function browserEgress(): Promise<{ url: string; close: () => void }> {
  const sockets = new Set<Socket>();
  const proxy = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => { socket.destroy(); });
    socket.on('close', () => { sockets.delete(socket); });
    socket.setTimeout(15_000, () => { socket.destroy(); });
    forward(socket).catch(() => { socket.destroy(); });
  });
  proxy.maxConnections = 64;
  await new Promise<void>((resolve, reject) => {
    proxy.on('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  const at = proxy.address();
  if (!at || typeof at === 'string') throw new Error('No local proxy');
  return {
    url: `socks5://127.0.0.1:${String(at.port)}`,
    close: () => {
      proxy.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
