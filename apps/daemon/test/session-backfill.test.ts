import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MetroApiRefusal } from '../src/connectors/metro-api.ts';
import { Backfill, type BackfillOptions } from '../src/sessions/backfill.ts';
import type { FileAsk } from '../src/sessions/fetch.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import { stageSession } from '../src/sessions/stage.ts';
import { stagingOf } from '../src/sessions/start.ts';
import { diskStage, Metro, type DiskStage } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const MIB = 1024 * 1024;

let dir: string;
let metro: Metro;
let asked: string[][];
let gate: Promise<void> | null;
let open: () => void;
let clock: number;
let pauses: number[];

const local = (path: string): string => join(dir, 'project', path);
const result = (i: number): string => `${S}/tool-results/r${String(i)}.txt`;

function world(inUse: () => string[] = () => [S], options: Partial<BackfillOptions> = {}): { backfill: Backfill; staging: DiskStage } {
  const after = (ms: number, wake: () => void): void => {
    pauses.push(ms);
    clock += ms;
    setTimeout(wake, 0);
  };
  const backfill = new Backfill({ inUse, paceMs: 0, now: () => clock, after, ...options });
  const staging = diskStage(dir, metro, new SessionOffsets(() => join(dir, 'session-offsets.json')));
  const plain = staging.fetch;
  staging.fetch = async (asks: FileAsk[]) => {
    asked.push(asks.map((ask) => ask.path));
    const held = asks[0]?.path.endsWith('.jsonl') === true && !asks[0].path.includes('/') ? null : gate;
    if (held !== null) {
      gate = null;
      await held;
    }
    return plain(asks);
  };
  staging.later = (session, wanted, keep) => {
    backfill.add(session, staging, wanted, keep);
  };
  return { backfill, staging };
}

function holdGate(): void {
  gate = new Promise((resolve) => {
    open = resolve;
  });
}

async function drained(backfill: Backfill, sessions = [S]): Promise<void> {
  for (let i = 0; i < 400 && sessions.some((session) => backfill.pending(session, () => true)); i += 1) await Bun.sleep(5);
}

const busy = (status: number): Error => new MetroApiRefusal('busy', status, null);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-backfill-'));
  metro = new Metro();
  asked = [];
  gate = null;
  open = () => undefined;
  clock = 10_000;
  pauses = [];
  metro.hold(`${S}.jsonl`, randomBytes(100));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a session's other files while it runs", () => {
  test('hundreds of small files come a few requests at a time, one request every two seconds', async () => {
    const files = Array.from({ length: 700 }, (_, i) => [result(i), randomBytes(500 + i)] as const);
    for (const [path, bytes] of files) metro.hold(path, bytes);
    const { backfill, staging } = world(undefined, { paceMs: 2_000, wait: (ms) => { pauses.push(ms); clock += ms; return Promise.resolve(); } });
    expect(await stageSession(staging, S)).toMatchObject({ files: 1, later: 700 });
    await drained(backfill);
    expect(metro.fetches).toBe(4);
    expect(pauses).toEqual([2_000, 2_000]);
    for (const [path, bytes] of files) expect(readFileSync(local(path)).equals(bytes)).toBe(true);
  });

  test('a file a tool needs jumps the queue, and the wait ends once it is written', async () => {
    for (let i = 0; i < 4; i += 1) metro.hold(result(i), randomBytes(3 * MIB));
    const { backfill, staging } = world();
    holdGate();
    await stageSession(staging, S);
    const ready = backfill.need(S, { path: result(3) });
    open();
    expect(await ready).toBe(true);
    expect(existsSync(local(result(3)))).toBe(true);
    await drained(backfill);
    expect(asked).toEqual([[`${S}.jsonl`], [result(0)], [result(3)], [result(1)], [result(2)]]);
  });

  test('a worker named by its id comes first with its metadata; a name, or a worker with no file waiting, waits for nothing', async () => {
    for (const worker of ['a1', 'b2']) {
      metro.hold(`${S}/subagents/agent-${worker}.meta.json`, Buffer.from('{"agentType":"worker"}'));
      metro.hold(`${S}/subagents/agent-${worker}.jsonl`, randomBytes(3 * MIB));
    }
    metro.hold(result(0), randomBytes(3 * MIB));
    const { backfill, staging } = world();
    holdGate();
    await stageSession(staging, S);
    const one = backfill.need(S, { worker: 'b2' });
    const flying = backfill.need(S, { worker: 'a1' });
    expect(await backfill.need(S, { worker: 'researcher' })).toBe(true);
    expect(await backfill.need(S, { worker: 'c3' })).toBe(true);
    open();
    expect(await one).toBe(true);
    expect(existsSync(local(`${S}/subagents/agent-b2.jsonl`))).toBe(true);
    expect(await flying).toBe(true);
    expect(existsSync(local(`${S}/subagents/agent-a1.jsonl`))).toBe(true);
    await drained(backfill);
    expect(asked[2]).toEqual([`${S}/subagents/agent-b2.jsonl`]);
  });

  test('a chat that ended stops its files; the main session keeps going', async () => {
    for (let i = 0; i < 3; i += 1) metro.hold(result(i), randomBytes(3 * MIB));
    let live = [S];
    const chat = world(() => live);
    holdGate();
    await stageSession(chat.staging, S);
    live = [];
    open();
    await drained(chat.backfill);
    expect([0, 1, 2].map((i) => existsSync(local(result(i))))).toEqual([true, false, false]);
    expect(chat.backfill.knows(S)).toBe(false);
    rmSync(join(dir, 'project'), { recursive: true, force: true });
    const main = world(() => []);
    await stageSession(main.staging, S, { deadline: Date.now() + 60_000 });
    await drained(main.backfill);
    expect([0, 1, 2].map((i) => existsSync(local(result(i))))).toEqual([true, true, true]);
    expect(main.backfill.knows(S)).toBe(true);
  });

  test('Metro asking to slow down pauses every session and drops nothing; a refusal drops only its batch and frees whoever waited for it', async () => {
    for (let i = 0; i < 3; i += 1) metro.hold(result(i), randomBytes(3 * MIB));
    const { backfill, staging } = world();
    const plain = staging.fetch;
    const failures = [busy(429), busy(429), busy(403)];
    staging.fetch = (asks) => {
      const failure = asks[0]?.path === `${S}.jsonl` ? undefined : failures.shift();
      return failure === undefined ? plain(asks) : Promise.reject(failure);
    };
    await stageSession(staging, S);
    expect(await backfill.need(S, { path: result(0) })).toBe(true);
    await drained(backfill);
    expect(pauses).toEqual([10_000, 20_000]);
    expect([0, 1, 2].map((i) => existsSync(local(result(i))))).toEqual([false, true, true]);
  });

  test('a batch Metro keeps failing waits on its own: the other files and sessions go on, and only that batch is left for the next run', async () => {
    const T = 'c1f0c2d4-1111-4222-8333-444455556666';
    for (let i = 0; i < 3; i += 1) metro.hold(result(i), randomBytes(3 * MIB));
    metro.hold(`${T}.jsonl`, randomBytes(10));
    metro.hold(`${T}/tool-results/t.txt`, randomBytes(100));
    const wakes: (() => void)[] = [];
    const { backfill, staging } = world(() => [S, T], { after: (ms, wake) => { pauses.push(ms); wakes.push(wake); } });
    const plain = staging.fetch;
    let tries = 0;
    staging.fetch = (asks) => {
      if (asks[0]?.path !== result(0)) return plain(asks);
      tries += 1;
      return Promise.reject(busy(500));
    };
    await stageSession(staging, S);
    await stageSession(staging, T);
    await drained(backfill, [T]);
    expect(existsSync(local(`${T}/tool-results/t.txt`))).toBe(true);
    expect([tries, wakes.length]).toEqual([1, 1]);
    for (let i = 0; i < 400 && backfill.pending(S, () => true); i += 1) {
      clock += 300_000;
      wakes.shift()?.();
      await Bun.sleep(2);
    }
    expect([0, 1, 2].map((i) => existsSync(local(result(i))))).toEqual([false, true, true]);
    expect(tries).toBe(10);
    expect(Math.max(...pauses)).toBe(300_000);
    expect(backfill.knows(S)).toBe(false);
  });

  test('a session the box stopped knowing is listed again only while it runs, and the list of finished sessions stays bounded', async () => {
    const { backfill, staging } = world(() => []);
    for (let i = 0; i <= 1_000; i += 1) backfill.add(`gone-session-${String(i).padStart(4, '0')}`, staging, [], false);
    expect(backfill.knows('gone-session-0000')).toBe(false);
    expect(backfill.knows('gone-session-1000')).toBe(true);
    const places = { offsets: new SessionOffsets(() => join(dir, 'o.json')), key: () => null, api: { base: 'https://api.test', now: () => Date.now(), fetch: () => Promise.reject(new Error('no call expected')) }, root: () => join(dir, 'project'), ledgerPath: () => join(dir, 'ledger.json') };
    expect(await stagingOf(places, backfill).need(S, { path: result(0) })).toBe(false);
    await expect(stagingOf(places, new Backfill({ inUse: () => [S] })).need(S, { path: result(0) })).rejects.toThrow('no agent key');
    expect(existsSync(local(`${S}.jsonl`))).toBe(false);
    mkdirSync(local(S), { recursive: true });
    writeFileSync(local(`${S}.jsonl`), 'one line\n');
    const file = await stagingOf(places, backfill).file(`${S}.jsonl`);
    expect(file === null ? null : Buffer.concat(await file.toArray()).toString('utf8')).toBe('one line\n');
    expect(await stagingOf(places, backfill).file(`${S}/subagents/agent-none.jsonl`)).toBeNull();
  });

  test('a wait ends after its time even while the file is still coming, and stopping frees every wait', async () => {
    for (let i = 0; i < 2; i += 1) metro.hold(result(i), randomBytes(3 * MIB));
    const { backfill, staging } = world();
    holdGate();
    await stageSession(staging, S);
    expect(await backfill.need(S, { path: result(0) }, 20)).toBe(false);
    const waiting = backfill.need(S, { path: result(0) });
    backfill.stop();
    expect(await waiting).toBe(false);
    open();
    await drained(backfill);
    expect([0, 1].map((i) => existsSync(local(result(i))))).toEqual([true, false]);
  });
});
