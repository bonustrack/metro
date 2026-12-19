import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { SESSION_CHUNK_BYTES as CHUNK } from '@metro-labs/core/session-paths';
import { setKeyMap } from '../src/agents/keys.ts';
import { newAgentKey } from '../src/connectors/agent-key.ts';
import { handleSessionsEndpoint, SESSIONS_STAGE } from '../src/mcp/sessions-endpoint.ts';
import { ApiError } from '@metro-labs/http/api-error';
import { MetroApiRefusal } from '../src/connectors/metro-api.ts';
import { fileReader } from '../src/sessions/client.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import type { Need } from '../src/sessions/backfill.ts';
import { fetchWanted, stageMain, stageSession, type StageDeps } from '../src/sessions/stage.ts';
import { presentOf } from '../src/sessions/start.ts';
import { serveApi, type Served } from './serve.ts';
import { diskStage, Metro, type DiskStage } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const KEY = `mk_${'s'.repeat(43)}`;

let dir: string;
let metro: Metro;
let ledger: Record<string, unknown> | null;

function deps(): DiskStage {
  return { ...diskStage(dir, metro, new SessionOffsets(() => join(dir, 'session-offsets.json'))), ledger: () => Promise.resolve(ledger) };
}

const local = (path: string): string => join(dir, 'project', path);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-stage-'));
  metro = new Metro();
  ledger = null;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('fetching a session from Metro before it runs', () => {
  test('only the transcript is written before the run; its workers follow, each byte for byte after every chunk matched its hash', async () => {
    const main = randomBytes(3 * CHUNK + 17);
    const worker = randomBytes(100);
    metro.hold(`${S}.jsonl`, main);
    metro.hold(`${S}/subagents/agent-a1.jsonl`, worker);
    metro.hold(`${S}/tool-results/gone.txt`, Buffer.from('x'));
    metro.deleted.add(`${S}/tool-results/gone.txt`);
    const staging = deps();
    expect(await stageSession(staging, S)).toEqual({ files: 1, bytes: main.length, incomplete: 0, later: 1 });
    expect(readFileSync(local(`${S}.jsonl`)).equals(main)).toBe(true);
    await staging.settled();
    expect(readFileSync(local(`${S}/subagents/agent-a1.jsonl`)).equals(worker)).toBe(true);
    expect(existsSync(local(`${S}/tool-results/gone.txt`))).toBe(false);
  });

  test("a file already on the box is never overwritten, even when Metro's copy differs", async () => {
    mkdirSync(join(dir, 'project'), { recursive: true });
    writeFileSync(local(`${S}.jsonl`), 'newer on the box');
    metro.hold(`${S}.jsonl`, Buffer.from('older in Metro'));
    expect(await stageSession(deps(), S)).toEqual({ files: 0, bytes: 0, incomplete: 0, later: 0 });
    expect(readFileSync(local(`${S}.jsonl`), 'utf8')).toBe('newer on the box');
  });

  test('a session already on the box is checked with one listing of its folder, never file by file', async () => {
    mkdirSync(join(dir, 'project', S, 'subagents'), { recursive: true });
    writeFileSync(local(`${S}.jsonl`), 'on the box');
    metro.hold(`${S}.jsonl`, Buffer.from('on the box'));
    for (let i = 0; i < 40; i += 1) {
      for (const name of [`agent-w${String(i)}.jsonl`, `agent-w${String(i)}.meta.json`]) {
        writeFileSync(local(`${S}/subagents/${name}`), 'x');
        metro.hold(`${S}/subagents/${name}`, Buffer.from('x'));
      }
    }
    metro.hold(`${S}/tool-results/missing.txt`, Buffer.from('y'));
    const checked: string[] = [];
    const left: string[][] = [];
    const staging: StageDeps = {
      ...deps(),
      exists: (path) => { checked.push(path); return Promise.resolve(existsSync(path)); },
      later: (_session, wanted) => { left.push(wanted.map((want) => want.file.path)); },
    };
    expect(await stageSession(staging, S)).toEqual({ files: 0, bytes: 0, incomplete: 0, later: 1 });
    expect(checked).toEqual([]);
    expect(left).toEqual([[`${S}/tool-results/missing.txt`]]);
  });

  test('a session folder that cannot be listed falls back to one check per file', async () => {
    mkdirSync(join(dir, 'project'), { recursive: true });
    writeFileSync(join(dir, 'project', S), 'a file where the folder should be');
    writeFileSync(local(`${S}.jsonl`), 'on the box');
    const here = await presentOf(join(dir, 'project'), S);
    expect(await here(local(`${S}.jsonl`))).toBe(true);
    expect(await here(local(`${S}/subagents/agent-a1.jsonl`))).toBe(false);
  });

  test('a file Metro does not hold whole, or whose bytes do not match, is not written at all', async () => {
    metro.hold(`${S}.jsonl`, randomBytes(2 * CHUNK + 1));
    metro.files.get(`${S}.jsonl`)?.chunks.delete(1);
    metro.hold(`${S}/subagents/agent-a1.jsonl`, randomBytes(2 * CHUNK));
    metro.corrupt = { path: `${S}/subagents/agent-a1.jsonl`, seq: 1 };
    const staging = deps();
    expect(await stageSession(staging, S)).toEqual({ files: 0, bytes: 0, incomplete: 1, later: 1 });
    await staging.settled();
    expect(existsSync(local(`${S}.jsonl`))).toBe(false);
    expect(existsSync(local(`${S}/subagents/agent-a1.jsonl`))).toBe(false);
    expect(readdirSync(join(dir, 'project', S, 'subagents')).filter((n) => n.includes('.metro-'))).toEqual([]);
  });

  test("the runner's state comes back from Metro only when the box lost it, and names the session to fetch", async () => {
    metro.hold(`${S}.jsonl`, Buffer.from('{"type":"user"}\n'));
    ledger = { sessionId: S, unanswered: [] };
    expect(await stageMain(deps())).toMatchObject({ files: 1 });
    expect(JSON.parse(readFileSync(join(dir, '.metro', 'agent-session.json'), 'utf8'))).toEqual(ledger);
    writeFileSync(join(dir, '.metro', 'agent-session.json'), JSON.stringify({ sessionId: 'kept-on-the-box-0001' }));
    ledger = { sessionId: 'from-metro-0000001' };
    await stageMain(deps());
    expect(JSON.parse(readFileSync(join(dir, '.metro', 'agent-session.json'), 'utf8'))).toEqual({ sessionId: 'kept-on-the-box-0001' });
  });

  test('no state anywhere starts fresh with nothing fetched', async () => {
    expect(await stageMain(deps())).toEqual({ files: 0, bytes: 0, incomplete: 0, later: 0 });
  });

  test('the files left for later go metadata first, then worker transcripts, then tool results', async () => {
    metro.hold(`${S}.jsonl`, randomBytes(10));
    metro.hold(`${S}/tool-results/r1.txt`, randomBytes(10));
    metro.hold(`${S}/subagents/agent-a1.jsonl`, randomBytes(10));
    metro.hold(`${S}/subagents/agent-a1.meta.json`, randomBytes(10));
    const left: string[][] = [];
    await stageSession({ ...deps(), later: (_session, wanted) => { left.push(wanted.map((want) => want.file.path)); } }, S);
    expect(left).toEqual([[`${S}/subagents/agent-a1.meta.json`, `${S}/subagents/agent-a1.jsonl`, `${S}/tool-results/r1.txt`]]);
  });
});

describe('Metro busy before a run', () => {
  const busy = (status: number): Error => new MetroApiRefusal('busy', status, null);

  test('a 429, a 5xx or no answer is tried again with a growing pause, and the run gets its transcript', async () => {
    const bytes = randomBytes(40);
    metro.hold(`${S}.jsonl`, bytes);
    const failures = [busy(429), new ApiError('api.metro.box is unavailable', 503), busy(502)];
    const pauses: number[] = [];
    const staging = deps();
    const flaky: StageDeps = {
      ...staging,
      fetch: (asks) => {
        const failure = failures.shift();
        return failure === undefined ? staging.fetch(asks) : Promise.reject(failure);
      },
      wait: (ms) => { pauses.push(ms); return Promise.resolve(); },
    };
    expect(await stageSession(flaky, S)).toMatchObject({ files: 1 });
    expect(pauses).toEqual([2_000, 4_000, 8_000]);
    expect(readFileSync(local(`${S}.jsonl`)).equals(bytes)).toBe(true);
  });

  test('a refusal is not tried again, and no time left ends the tries', async () => {
    metro.hold(`${S}.jsonl`, randomBytes(40));
    let asked = 0;
    const refused: StageDeps = { ...deps(), files: () => { asked += 1; return Promise.reject(busy(403)); } };
    await expect(stageSession(refused, S)).rejects.toThrow('busy');
    expect(asked).toBe(1);
    let clock = 0;
    const late: StageDeps = { ...deps(), now: () => (clock += 3 * 60_000), files: () => { asked += 1; return Promise.reject(busy(503)); } };
    await expect(stageSession(late, S)).rejects.toThrow('busy');
    expect(asked).toBeLessThan(6);
  });
});

describe('a file the budget had no room for', () => {
  for (const listsEmpty of [false, true])
    test(`is asked for again and written whole${listsEmpty ? ', also when the answer lists it with no chunk' : ''}`, async () => {
      const first = randomBytes(5 * 1024 * 1024 - 100);
      const second = randomBytes(1000);
      metro.listsEmpty = listsEmpty;
      metro.hold(`${S}/tool-results/a.txt`, first);
      metro.hold(`${S}/tool-results/b.txt`, second);
      const wanted = metro.known([`${S}/tool-results/a.txt`, `${S}/tool-results/b.txt`]).map((file) => ({ file, from: 0, main: false }));
      expect(await fetchWanted(deps(), wanted)).toEqual({ files: 2, bytes: first.length + second.length, incomplete: 0, later: 0 });
      expect(metro.fetches).toBe(2);
      expect(readFileSync(local(`${S}/tool-results/a.txt`)).equals(first)).toBe(true);
      expect(readFileSync(local(`${S}/tool-results/b.txt`)).equals(second)).toBe(true);
    });
});

describe('an api.metro.box without the batched read', () => {
  test('a 404 on the batched read falls back to one file a request, and the files still arrive whole', async () => {
    const paths: string[] = [];
    const held = new Map([[`${S}/tool-results/a.txt`, randomBytes(40)], [`${S}/tool-results/b.txt`, randomBytes(50)]]);
    const api = {
      base: 'https://api.test',
      now: () => Date.now(),
      fetch: (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        paths.push(path);
        if (path !== '/api/agents/sessions/read') return Promise.resolve(new Response('', { status: 404 }));
        const asked = JSON.parse(String(init.body)) as { path: string };
        const bytes = held.get(asked.path) ?? Buffer.alloc(0);
        return Promise.resolve(Response.json({ path: asked.path, size: bytes.length, deleted: false, chunks: [{ seq: 0, data: bytes.toString('base64') }] }));
      },
    };
    const key = newAgentKey();
    const read = fileReader(api, () => key);
    const asks = [...held.keys()].map((path) => ({ path, from: 0 }));
    const first = await read(asks);
    const second = await read(asks.slice(1));
    expect(paths).toEqual(['/api/agents/sessions/read-files', '/api/agents/sessions/read', '/api/agents/sessions/read']);
    expect(first.map((f) => f.path)).toEqual([`${S}/tool-results/a.txt`]);
    expect(first[0]?.chunks[0]?.data.equals(held.get(`${S}/tool-results/a.txt`) ?? Buffer.alloc(0))).toBe(true);
    expect(second[0]?.chunks[0]?.data.equals(held.get(`${S}/tool-results/b.txt`) ?? Buffer.alloc(0))).toBe(true);
  });

  test('a file Metro could not open comes back as not given, and only that file', async () => {
    const bytes = randomBytes(30);
    const api = {
      base: 'https://api.test',
      now: () => Date.now(),
      fetch: () => Promise.resolve(Response.json({ files: [{ path: `${S}/tool-results/a.txt`, unreadable: true }, { path: `${S}/tool-results/b.txt`, size: 30, deleted: false, chunks: [{ seq: 0, data: bytes.toString('base64') }] }] })),
    };
    const key = newAgentKey();
    const answer = await fileReader(api, () => key)([{ path: `${S}/tool-results/a.txt`, from: 0 }, { path: `${S}/tool-results/b.txt`, from: 0 }]);
    expect(answer.map((file) => file.gone)).toEqual([true, false]);
    expect(answer[1]?.chunks[0]?.data.equals(bytes)).toBe(true);
  });
});

describe('the endpoint a runner calls', () => {
  let server: Served;
  let url = '';
  const asked: string[] = [];
  const needs: unknown[] = [];

  beforeEach(async () => {
    setKeyMap([{ key: KEY, agentId: 'agent000001' }]);
    asked.length = 0;
    needs.length = 0;
    server = await serveApi((req, res) => {
      const routes = {
        main: () => { asked.push('main'); return Promise.resolve({ files: 0, bytes: 0, incomplete: 0, later: 0 }); },
        session: (id: string) => { asked.push(id); return Promise.resolve({ files: 1, bytes: 5, incomplete: 0, later: 2 }); },
        need: (id: string, need: Need) => { needs.push([id, need]); return Promise.resolve(true); },
        file: (path: string) => { asked.push(`file ${path}`); return Promise.resolve(path.startsWith(S) ? Readable.from([Buffer.from(`bytes of ${path}`)]) : null); },
      };
      return handleSessionsEndpoint(req, res, routes);
    });
    url = `${server.base}${SESSIONS_STAGE}`;
  });

  afterEach(async () => {
    await server.close();
  });

  const post = (body: unknown, key = KEY) => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  test('only the agent key, only a POST, only a main or a session id', async () => {
    expect((await post({ main: true }, 'mk_wrong')).status).toBe(401);
    expect((await fetch(url, { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(405);
    expect((await post({ session: '../etc' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect(await (await post({ session: S })).json()).toEqual({ files: 1, bytes: 5, incomplete: 0, later: 2 });
    expect((await post({ main: true })).status).toBe(200);
    expect(asked).toEqual([S, 'main']);
  });

  test('a file a tool needs is asked by its session: one worker by its id, or one file of that session', async () => {
    expect(await (await post({ session: S, worker: 'a1b2' })).json()).toEqual({ ready: true });
    expect(await (await post({ session: S, path: `${S}/tool-results/r1.txt` })).json()).toEqual({ ready: true });
    expect((await post({ session: S, worker: 'Ada Lovelace' })).status).toBe(400);
    expect((await post({ session: S, worker: 7 })).status).toBe(400);
    expect((await post({ session: S, path: `other-session-0001/tool-results/r1.txt` })).status).toBe(400);
    expect((await post({ session: S, path: `${S}.jsonl` })).status).toBe(400);
    expect((await post({ session: S, path: '../../etc/passwd' })).status).toBe(400);
    expect(needs).toEqual([[S, { worker: 'a1b2' }], [S, { path: `${S}/tool-results/r1.txt` }]]);
    expect(asked).toEqual([]);
  });

  test('a runner asks for the file itself: Metro stages it first, then answers its bytes, or 404 when it has none', async () => {
    const top = await post({ session: S, file: true });
    expect(top.status).toBe(200);
    expect(await top.text()).toBe(`bytes of ${S}.jsonl`);
    const worker = await post({ session: S, worker: 'a1b2', file: true });
    expect(await worker.text()).toBe(`bytes of ${S}/subagents/agent-a1b2.jsonl`);
    expect(await (await post({ session: S, path: `${S}/tool-results/r1.txt`, file: true })).text()).toBe(`bytes of ${S}/tool-results/r1.txt`);
    expect(asked).toEqual([S, `file ${S}.jsonl`, `file ${S}/subagents/agent-a1b2.jsonl`, `file ${S}/tool-results/r1.txt`]);
    expect(needs).toEqual([[S, { worker: 'a1b2' }], [S, { path: `${S}/tool-results/r1.txt` }]]);
    expect((await post({ session: 'other-session-0001', file: true })).status).toBe(404);
    expect(await (await post({ main: true, file: true })).json()).toEqual({ files: 0, bytes: 0, incomplete: 0, later: 0 });
  });

  test('a request that came through the public address is refused like a wrong key', async () => {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'metro-x.agents.metro.box' }, body: '{"main":true}' });
    expect(res.status).toBe(401);
  });
});
