import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { setKeyMap } from '../src/agents/keys.ts';
import { handleSessionsEndpoint, SESSIONS_STAGE } from '../src/mcp/sessions-endpoint.ts';
import type { KnownFile } from '../src/sessions/mirror.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import { stageMain, stageSession, type StageDeps } from '../src/sessions/stage.ts';
import { diskStage, Metro } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const KEY = `mk_${'s'.repeat(43)}`;
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

let dir: string;
let metro: Map<string, { bytes: Buffer; deleted?: boolean; drop?: number; corrupt?: number }>;
let ledger: Record<string, unknown> | null;

function known(path: string): KnownFile {
  const f = metro.get(path);
  const bytes = f?.bytes ?? Buffer.alloc(0);
  const chunks = Array.from({ length: chunkCount(bytes.length) }, (_, seq): [number, string] => [seq, sha(bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK))]).filter(([seq]) => seq !== f?.drop);
  return { path, size: bytes.length, compactAt: null, deleted: f?.deleted === true, kind: 'main', chat: null, chunks };
}

function deps(): StageDeps {
  return {
    ...diskStage(dir, new Metro(), new SessionOffsets(() => join(dir, 'session-offsets.json'))),
    root: () => join(dir, 'project'),
    ledgerPath: () => join(dir, '.metro', 'agent-session.json'),
    files: (session) => Promise.resolve([...metro.keys()].filter((p) => p.startsWith(session)).map(known)),
    chunks: (path, from) => {
      const f = metro.get(path);
      const bytes = f?.bytes ?? Buffer.alloc(0);
      return Promise.resolve(
        Array.from({ length: Math.max(0, Math.min(16, chunkCount(bytes.length) - from)) }, (_, i) => {
          const seq = from + i;
          const data = Buffer.from(bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK));
          if (seq === f?.corrupt) data[0] = (data[0] ?? 0) ^ 0xff;
          return { seq, data };
        }),
      );
    },
    ledger: () => Promise.resolve(ledger),
    exists: (path) => existsSync(path),
    readText: (path) => readFileSync(path, 'utf8'),
    writeFile: async (path, source) => {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.metro-test`;
      try {
        await pipeline(source, createWriteStream(tmp));
        writeFileSync(path, readFileSync(tmp));
      } finally {
        rmSync(tmp, { force: true });
      }
    },
    writeText: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    },
  };
}

const local = (path: string): string => join(dir, 'project', path);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-stage-'));
  metro = new Map();
  ledger = null;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('fetching a session from Metro before it runs', () => {
  test('a missing session and its workers are written byte for byte, after every chunk matched its hash', async () => {
    const main = randomBytes(3 * CHUNK + 17);
    const worker = randomBytes(100);
    metro.set(`${S}.jsonl`, { bytes: main });
    metro.set(`${S}/subagents/agent-a1.jsonl`, { bytes: worker });
    metro.set(`${S}/tool-results/gone.txt`, { bytes: Buffer.from('x'), deleted: true });
    expect(await stageSession(deps(), S)).toEqual({ files: 2, bytes: main.length + worker.length, incomplete: 0 });
    expect(readFileSync(local(`${S}.jsonl`)).equals(main)).toBe(true);
    expect(readFileSync(local(`${S}/subagents/agent-a1.jsonl`)).equals(worker)).toBe(true);
    expect(existsSync(local(`${S}/tool-results/gone.txt`))).toBe(false);
  });

  test("a file already on the box is never overwritten, even when Metro's copy differs", async () => {
    mkdirSync(join(dir, 'project'), { recursive: true });
    writeFileSync(local(`${S}.jsonl`), 'newer on the box');
    metro.set(`${S}.jsonl`, { bytes: Buffer.from('older in Metro') });
    expect(await stageSession(deps(), S)).toEqual({ files: 0, bytes: 0, incomplete: 0 });
    expect(readFileSync(local(`${S}.jsonl`), 'utf8')).toBe('newer on the box');
  });

  test('a file Metro does not hold whole, or whose bytes do not match, is not written at all', async () => {
    metro.set(`${S}.jsonl`, { bytes: randomBytes(2 * CHUNK + 1), drop: 1 });
    metro.set(`${S}/subagents/agent-a1.jsonl`, { bytes: randomBytes(2 * CHUNK), corrupt: 1 });
    expect(await stageSession(deps(), S)).toEqual({ files: 0, bytes: 0, incomplete: 2 });
    expect(existsSync(local(`${S}.jsonl`))).toBe(false);
    expect(existsSync(local(`${S}/subagents/agent-a1.jsonl`))).toBe(false);
    expect(readdirSync(join(dir, 'project', S, 'subagents')).filter((n) => n.includes('.metro-'))).toEqual([]);
  });

  test("the runner's state comes back from Metro only when the box lost it, and names the session to fetch", async () => {
    metro.set(`${S}.jsonl`, { bytes: Buffer.from('{"type":"user"}\n') });
    ledger = { sessionId: S, unanswered: [] };
    expect(await stageMain(deps())).toMatchObject({ files: 1 });
    expect(JSON.parse(readFileSync(join(dir, '.metro', 'agent-session.json'), 'utf8'))).toEqual(ledger);
    writeFileSync(join(dir, '.metro', 'agent-session.json'), JSON.stringify({ sessionId: 'kept-on-the-box-0001' }));
    ledger = { sessionId: 'from-metro-0000001' };
    await stageMain(deps());
    expect(JSON.parse(readFileSync(join(dir, '.metro', 'agent-session.json'), 'utf8'))).toEqual({ sessionId: 'kept-on-the-box-0001' });
  });

  test('no state anywhere starts fresh with nothing fetched', async () => {
    expect(await stageMain(deps())).toEqual({ files: 0, bytes: 0, incomplete: 0 });
  });
});

describe('the endpoint a runner calls', () => {
  let server: Server;
  let url = '';
  const asked: string[] = [];

  beforeEach(async () => {
    setKeyMap([{ key: KEY, agentId: 'agent000001' }]);
    asked.length = 0;
    server = createServer((req, res) => {
      const routes = { main: () => { asked.push('main'); return Promise.resolve({ files: 0, bytes: 0, incomplete: 0 }); }, session: (id: string) => { asked.push(id); return Promise.resolve({ files: 1, bytes: 5, incomplete: 0 }); } };
      if (!handleSessionsEndpoint(req, res, routes)) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve));
    url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}${SESSIONS_STAGE}`;
  });

  afterEach(() => {
    server.close();
  });

  const post = (body: unknown, key = KEY) => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  test('only the agent key, only a POST, only a main or a session id', async () => {
    expect((await post({ main: true }, 'mk_wrong')).status).toBe(401);
    expect((await fetch(url, { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(405);
    expect((await post({ session: '../etc' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect(await (await post({ session: S })).json()).toEqual({ files: 1, bytes: 5, incomplete: 0 });
    expect((await post({ main: true })).status).toBe(200);
    expect(asked).toEqual([S, 'main']);
  });

  test('a request that came through the public address is refused like a wrong key', async () => {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'metro-x.ts.net' }, body: '{"main":true}' });
    expect(res.status).toBe(401);
  });
});
