import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MetroApiRefusal } from '../src/connectors/metro-api.ts';
import { Backfill, type BackfillOptions } from '../src/sessions/backfill.ts';
import type { FileAsk } from '../src/sessions/fetch.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import { stageSession } from '../src/sessions/stage.ts';
import { diskStage, Metro, type DiskStage } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const MIB = 1024 * 1024;

let dir: string;
let metro: Metro;
let asked: string[][];
let gate: Promise<void> | null;
let open: () => void;

const local = (path: string): string => join(dir, 'project', path);
const result = (i: number): string => `${S}/tool-results/r${String(i)}.txt`;

function world(inUse: () => string[] = () => [S], options: Partial<BackfillOptions> = {}): { backfill: Backfill; staging: DiskStage } {
  const backfill = new Backfill({ inUse, paceMs: 0, ...options });
  const staging = diskStage(dir, metro, new SessionOffsets(() => join(dir, 'session-offsets.json')));
  const plain = staging.fetch;
  staging.fetch = async (asks: FileAsk[]) => {
    asked.push(asks.map((ask) => ask.path));
    const held = asks[0]?.path === `${S}.jsonl` ? null : gate;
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

async function drained(backfill: Backfill): Promise<void> {
  for (let i = 0; i < 400 && backfill.pending(S, () => true); i += 1) await Bun.sleep(5);
}

const busy = (status: number): Error => new MetroApiRefusal('busy', status, null);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-backfill-'));
  metro = new Metro();
  asked = [];
  gate = null;
  open = () => undefined;
  metro.hold(`${S}.jsonl`, randomBytes(100));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a session's other files while it runs", () => {
  test('hundreds of small files come a few requests at a time, one request every two seconds', async () => {
    const files = Array.from({ length: 700 }, (_, i) => [result(i), randomBytes(500 + i)] as const);
    for (const [path, bytes] of files) metro.hold(path, bytes);
    let clock = 10_000;
    const pauses: number[] = [];
    const { backfill, staging } = world(undefined, { paceMs: 2_000, now: () => clock, wait: (ms) => { pauses.push(ms); clock += ms; return Promise.resolve(); } });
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

  test('one worker is fetched with its metadata first; an unknown name waits for every worker file', async () => {
    for (const worker of ['a1', 'b2']) {
      metro.hold(`${S}/subagents/agent-${worker}.meta.json`, Buffer.from('{"agentType":"worker"}'));
      metro.hold(`${S}/subagents/agent-${worker}.jsonl`, randomBytes(3 * MIB));
    }
    metro.hold(result(0), randomBytes(3 * MIB));
    const { backfill, staging } = world();
    holdGate();
    await stageSession(staging, S);
    const one = backfill.need(S, { worker: 'b2' });
    const every = backfill.need(S, { worker: 'Ada' });
    open();
    expect(await one).toBe(true);
    expect(existsSync(local(`${S}/subagents/agent-b2.jsonl`))).toBe(true);
    expect(await every).toBe(true);
    expect(existsSync(local(`${S}/subagents/agent-a1.jsonl`))).toBe(true);
    expect(await backfill.need(S, { workers: true })).toBe(true);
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

  test('Metro busy pauses and asks again; a refusal drops only that batch and frees whoever waited for it', async () => {
    for (let i = 0; i < 3; i += 1) metro.hold(result(i), randomBytes(3 * MIB));
    const pauses: number[] = [];
    const { backfill, staging } = world(undefined, { wait: (ms) => { pauses.push(ms); return Promise.resolve(); } });
    const plain = staging.fetch;
    const failures = [busy(429), busy(403)];
    staging.fetch = (asks) => {
      const failure = asks[0]?.path === `${S}.jsonl` ? undefined : failures.shift();
      return failure === undefined ? plain(asks) : Promise.reject(failure);
    };
    await stageSession(staging, S);
    expect(await backfill.need(S, { path: result(0) })).toBe(true);
    await drained(backfill);
    expect(pauses).toEqual([10_000]);
    expect([0, 1, 2].map((i) => existsSync(local(result(i))))).toEqual([false, true, true]);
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
