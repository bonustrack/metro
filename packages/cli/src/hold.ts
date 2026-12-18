import type { EventEmitter } from 'node:events';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

const LISTEN_ATTEMPTS = 10;
const LISTEN_RETRY_MS = 500;
const STOPPED = 503;

export const STOPPED_MESSAGE =
  'metro is stopped on this machine. Start it from the Server page on metro.box, or run metro serve.';

export interface HoldInfo {
  port: number;
  host: string;
  owner: string | null;
  version: string;
  lockFile: string | null;
}

interface HoldDeps {
  signals?: EventEmitter;
  log?: (line: string) => void;
}

type HoldEnd = 'start' | 'exit';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function corsHeaders(req: IncomingMessage): Record<string, string> {
  return {
    'access-control-allow-origin': req.headers.origin ?? '*',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type',
    'access-control-allow-private-network': 'true',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...corsHeaders(req),
  });
  res.end(JSON.stringify(body));
}

function holdRequest(req: IncomingMessage, res: ServerResponse, info: HoldInfo, onStart: () => void): void {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req)).end();
    return;
  }
  if (path === '/api/mode' && req.method === 'GET') {
    sendJson(req, res, 200, {
      mode: 'local',
      owner: info.owner,
      version: info.version,
      stopped: true,
    });
    return;
  }
  if (path === '/api/start') {
    if (req.method !== 'POST') {
      sendJson(req, res, 405, { error: 'method not allowed' });
      return;
    }
    sendJson(req, res, 200, { starting: true });
    onStart();
    return;
  }
  if (path === '/health' || path === '/healthz') {
    sendJson(req, res, STOPPED, { status: 'stopped', version: info.version });
    return;
  }
  sendJson(req, res, STOPPED, { error: STOPPED_MESSAGE, stopped: true });
}

export const holdServer = (info: HoldInfo, onStart: () => void): Server =>
  createServer((req, res) => {
    holdRequest(req, res, info, onStart);
  });

async function listen(server: Server, info: HoldInfo): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(info.port, info.host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return;
    } catch (err) {
      if (attempt >= LISTEN_ATTEMPTS) throw err;
      await wait(LISTEN_RETRY_MS);
    }
  }
}

const CLOSE_WAIT_MS = 2_000;

const close = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, CLOSE_WAIT_MS);
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.closeAllConnections();
  });

function releaseLock(lockFile: string): void {
  try {
    if (readFileSync(lockFile, 'utf8').trim() === String(process.pid)) rmSync(lockFile, { force: true });
  } catch {
    return;
  }
}

export const holdBanner = (info: HoldInfo): string =>
  `metro is stopped. Holding http://${info.host}:${String(info.port)} ` +
  'until Start on the Server page; Ctrl-C or metro stop ends metro serve';

export async function holdUntilStart(info: HoldInfo, deps: HoldDeps = {}): Promise<HoldEnd> {
  const signals = deps.signals ?? process;
  const log =
    deps.log ??
    ((line: string): void => {
      process.stderr.write(`${line}\n`);
    });
  let finish: (end: HoldEnd) => void = () => undefined;
  let ending: HoldEnd | null = null;
  const ended = new Promise<HoldEnd>((resolve) => {
    finish = (end: HoldEnd): void => {
      ending ??= end;
      resolve(end);
    };
  });
  const server = holdServer(info, () => {
    finish('start');
  });
  const onSignal = (): void => {
    finish('exit');
  };
  signals.on('SIGINT', onSignal);
  signals.on('SIGTERM', onSignal);
  if (info.lockFile !== null) writeFileSync(info.lockFile, String(process.pid));
  await listen(server, info);
  if (ending === null) log(holdBanner(info));
  const end = await ended;
  signals.off('SIGINT', onSignal);
  signals.off('SIGTERM', onSignal);
  await close(server);
  if (info.lockFile !== null) releaseLock(info.lockFile);
  return end;
}
