import { afterEach, describe, expect, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import type { KnownFile, ListedFile } from '../src/sessions/mirror.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import { prune, QUIET_MS, type PruneDeps } from '../src/sessions/prune.ts';

const MAIN = 'a1a1a1a1-1111-4111-8111-111111111111';
const OLD = 'b2b2b2b2-2222-4222-8222-222222222222';
const CHAT = 'c3c3c3c3-3333-4333-8333-333333333333';
const NOW = 1_800_000_000_000;
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

interface World {
  disk: Map<string, { bytes: Buffer; mtimeMs: number }>;
  metro: Map<string, { bytes: Buffer; deleted?: boolean; drop?: number }>;
  busy: Set<string>;
  removed: string[];
  dirs: string[];
  offsets: SessionOffsets;
  touchDuring?: string;
}

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function known(world: World, path: string): KnownFile | null {
  const m = world.metro.get(path);
  if (m === undefined) return null;
  const chunks = Array.from({ length: chunkCount(m.bytes.length) }, (_, seq): [number, string] => [seq, sha(m.bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK))]).filter(([seq]) => seq !== m.drop);
  return { path, size: m.bytes.length, compactAt: null, deleted: m.deleted === true, kind: 'other', chat: null, chunks };
}

function deps(world: World): PruneDeps {
  let reads = 0;
  return {
    offsets: world.offsets,
    root: () => '/root',
    list: () => Promise.resolve<ListedFile[]>([...world.disk].map(([path, f]) => ({ path, size: f.bytes.length, mtimeMs: f.mtimeMs }))),
    known: (paths) => Promise.resolve(paths.flatMap((p) => known(world, p) ?? [])),
    read: (path, start, length) => {
      reads += 1;
      if (world.touchDuring === path && reads === 1) {
        const f = world.disk.get(path);
        if (f !== undefined) f.mtimeMs = NOW;
      }
      return Promise.resolve(Buffer.from(world.disk.get(path)?.bytes.subarray(start, start + length) ?? Buffer.alloc(0)));
    },
    remove: (paths) => {
      for (const p of paths) {
        world.removed.push(p);
        world.disk.delete(p.slice('/root/'.length));
      }
    },
    removeEmptyDirs: (dirs) => {
      world.dirs.push(...dirs);
    },
    inUse: () => world.busy,
    now: () => NOW,
  };
}

const quiet = NOW - QUIET_MS - 1;

function world(): World {
  const dir = mkdtempSync(join(tmpdir(), 'metro-prune-'));
  made.push(dir);
  return { disk: new Map(), metro: new Map(), busy: new Set([MAIN]), removed: [], dirs: [], offsets: new SessionOffsets(() => join(dir, 'session-offsets.json')) };
}

function both(w: World, path: string, bytes: Buffer, mtimeMs = quiet): void {
  w.disk.set(path, { bytes, mtimeMs });
  w.metro.set(path, { bytes });
}

describe("removing the box's copy of a session", () => {
  test('a quiet file Metro holds byte for byte goes, with its emptied folders, and the main session stays', async () => {
    const w = world();
    both(w, `${OLD}.jsonl`, randomBytes(3 * CHUNK + 5));
    both(w, `${OLD}/subagents/agent-x1.jsonl`, randomBytes(100));
    both(w, `${MAIN}.jsonl`, randomBytes(10));
    expect(await prune(deps(w))).toEqual({ removed: 2, bytes: 3 * CHUNK + 5 + 100 });
    expect(w.removed.sort()).toEqual([`/root/${OLD}.jsonl`, `/root/${OLD}/subagents/agent-x1.jsonl`]);
    expect(w.dirs).toEqual([`/root/${OLD}/subagents`, `/root/${OLD}`]);
    expect([...w.disk.keys()]).toEqual([`${MAIN}.jsonl`]);
  });

  test('a live chat, a file changed in the last 10 minutes, and one Metro does not hold whole all stay', async () => {
    const w = world();
    w.busy.add(CHAT);
    both(w, `${CHAT}.jsonl`, randomBytes(50));
    both(w, `${OLD}.jsonl`, randomBytes(50), NOW - 60_000);
    w.disk.set(`${OLD}/tool-results/r.txt`, { bytes: randomBytes(2 * CHUNK), mtimeMs: quiet });
    w.metro.set(`${OLD}/tool-results/r.txt`, { bytes: w.disk.get(`${OLD}/tool-results/r.txt`)?.bytes ?? Buffer.alloc(0), drop: 1 });
    expect(await prune(deps(w))).toEqual({ removed: 0, bytes: 0 });
    expect(w.disk.size).toBe(3);
  });

  test('one differing byte, a different size, or a file Metro never got keeps the copy', async () => {
    const w = world();
    const bytes = randomBytes(2 * CHUNK);
    w.disk.set(`${OLD}.jsonl`, { bytes, mtimeMs: quiet });
    const changed = Buffer.from(bytes);
    changed[CHUNK + 3] = (changed[CHUNK + 3] ?? 0) ^ 1;
    w.metro.set(`${OLD}.jsonl`, { bytes: changed });
    w.disk.set(`${CHAT}.jsonl`, { bytes: randomBytes(20), mtimeMs: quiet });
    w.metro.set(`${CHAT}.jsonl`, { bytes: randomBytes(21) });
    w.disk.set(`${OLD}/subagents/agent-y.jsonl`, { bytes: randomBytes(20), mtimeMs: quiet });
    expect(await prune(deps(w))).toEqual({ removed: 0, bytes: 0 });
  });

  test('a file deleted in Metro goes without being read, unless its session is in use', async () => {
    const w = world();
    w.disk.set(`${OLD}.jsonl`, { bytes: randomBytes(10), mtimeMs: quiet });
    w.metro.set(`${OLD}.jsonl`, { bytes: Buffer.alloc(0), deleted: true });
    w.disk.set(`${MAIN}/tool-results/a.txt`, { bytes: randomBytes(10), mtimeMs: quiet });
    w.metro.set(`${MAIN}/tool-results/a.txt`, { bytes: Buffer.alloc(0), deleted: true });
    expect(await prune(deps(w))).toEqual({ removed: 1, bytes: 10 });
    expect([...w.disk.keys()]).toEqual([`${MAIN}/tool-results/a.txt`]);
  });

  test('a file that changes while it is being checked is not removed', async () => {
    const w = world();
    both(w, `${OLD}.jsonl`, randomBytes(CHUNK + 1));
    w.touchDuring = `${OLD}.jsonl`;
    expect(await prune(deps(w))).toEqual({ removed: 0, bytes: 0 });
    expect(w.disk.has(`${OLD}.jsonl`)).toBe(true);
  });

  test('a trimmed file is proven against the chunks of Metro it starts at, and its record goes with it', async () => {
    const w = world();
    const whole = randomBytes(6 * CHUNK + 100);
    const tail = whole.subarray(4 * CHUNK);
    w.metro.set(`${OLD}.jsonl`, { bytes: whole });
    w.disk.set(`${OLD}.jsonl`, { bytes: tail, mtimeMs: quiet });
    w.offsets.set(`${OLD}.jsonl`, { chunk: 4, head: sha(tail.subarray(0, CHUNK)), bytes: CHUNK });
    expect(await prune(deps(w))).toEqual({ removed: 1, bytes: tail.length });
    expect(w.offsets.get(`${OLD}.jsonl`)).toBeNull();
  });

  test('a trimmed file stays when one byte differs in Metro, Metro lacks a chunk before it, or its record fits nothing', async () => {
    const w = world();
    const whole = randomBytes(6 * CHUNK + 100);
    const changed = Buffer.from(whole);
    changed[5 * CHUNK + 1] = (changed[5 * CHUNK + 1] ?? 0) ^ 1;
    const record = { chunk: 4, head: sha(whole.subarray(4 * CHUNK, 5 * CHUNK)), bytes: CHUNK };
    for (const [id, metro] of [[OLD, { bytes: changed }], [CHAT, { bytes: whole, drop: 1 }]] as const) {
      w.metro.set(`${id}.jsonl`, metro);
      w.disk.set(`${id}.jsonl`, { bytes: whole.subarray(4 * CHUNK), mtimeMs: quiet });
      w.offsets.set(`${id}.jsonl`, record);
    }
    const other = 'd4d4d4d4-4444-4444-8444-444444444444.jsonl';
    both(w, other, randomBytes(6 * CHUNK));
    w.offsets.set(other, record);
    expect(await prune(deps(w))).toEqual({ removed: 0, bytes: 0 });
    expect([w.offsets.get(`${OLD}.jsonl`), w.offsets.get(other)]).toEqual([record, record]);
  });
});
