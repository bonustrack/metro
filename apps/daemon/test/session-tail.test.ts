import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK } from '@metro-labs/core/session-paths';
import { type Head, SessionOffsets } from '../src/sessions/offsets.ts';
import { stageMain, stageSession } from '../src/sessions/stage.ts';
import { Box, diskPlace, diskStage, Metro, mirrorOf, settle, sha } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const MAIN = `${S}.jsonl`;
const WORKER = `${S}/subagents/agent-a1.jsonl`;
const BOUNDARY = '{"type":"system","subtype":"compact_boundary"}\n';
const AS_MAIN = { [S]: { kind: 'main' as const, chat: null } };

let dir: string;
let offsets: SessionOffsets;

const recordFile = (): string => join(dir, 'session-offsets.json');
const local = (path: string): string => join(dir, 'project', path);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-tail-'));
  offsets = new SessionOffsets(recordFile);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function session(chunks = 24, boundaryChunk = 21): { bytes: Buffer; compactAt: number } {
  const before = randomBytes(boundaryChunk * CHUNK + 1000);
  const after = randomBytes(chunks * CHUNK - before.length + 77);
  return { bytes: Buffer.concat([before, Buffer.from(`\n${BOUNDARY}`), after]), compactAt: before.length + 1 };
}

const headAt = (bytes: Buffer, chunk: number): Head => ({ chunk, head: sha(bytes.subarray(chunk * CHUNK, (chunk + 1) * CHUNK)), bytes: Math.min(CHUNK, bytes.length - chunk * CHUNK) });

function onDisk(path: string, bytes: Buffer): void {
  mkdirSync(join(local(path), '..'), { recursive: true });
  writeFileSync(local(path), bytes);
}

function mainLedger(): void {
  mkdirSync(join(dir, '.metro'), { recursive: true });
  writeFileSync(join(dir, '.metro', 'agent-session.json'), JSON.stringify({ sessionId: S }));
}

function boxMirror(metro: Metro, box: Box) {
  return mirrorOf(metro, { offsets, list: () => box.list(), read: (path, start, length) => box.read(path, start, length), kinds: AS_MAIN });
}

describe('a trimmed main session file is saved with its offset', () => {
  test("local chunks are Metro's chunks after the offset, sizes and the compact boundary are shifted, and nothing is sent twice", async () => {
    const { bytes, compactAt } = session();
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    const box = new Box();
    box.write(MAIN, bytes.subarray(21 * CHUNK));
    offsets.set(MAIN, headAt(bytes, 21));
    const m = boxMirror(metro, box);
    expect((await m.tick()).files).toBe(0);
    expect(box.reads).toBeLessThanOrEqual(2);
    const extra = Buffer.concat([Buffer.from(`\n${BOUNDARY}`), randomBytes(CHUNK)]);
    box.write(MAIN, Buffer.concat([bytes.subarray(21 * CHUNK), extra]));
    await settle(m);
    expect(metro.sentSeqs(MAIN)).toEqual([24, 25]);
    expect(metro.bytesOf(MAIN).equals(Buffer.concat([bytes, extra]))).toBe(true);
    expect(metro.files.get(MAIN)).toMatchObject({ size: bytes.length + extra.length, compactAt: bytes.length + 1 });
    expect(metro.saves.flat().every((file) => file.title === undefined && file.size === metro.files.get(MAIN)?.size)).toBe(true);
  });

  test('a whole file with no record is saved from its first chunk, with its title', async () => {
    const metro = new Metro();
    const box = new Box();
    offsets.set(`${'a'.repeat(8)}-other.jsonl`, headAt(randomBytes(3 * CHUNK), 1));
    box.write(MAIN, Buffer.concat([Buffer.from('{"type":"user"}\n'), randomBytes(2 * CHUNK)]));
    await settle(boxMirror(metro, box));
    expect(metro.sentSeqs(MAIN, 0)).toEqual([0, 1, 2]);
    expect(metro.files.get(MAIN)?.title).toBe('first prompt');
  });
});

describe('which offset a file has, decided when the mirror learns it', () => {
  const reader = (bytes: Buffer) => (start: number, length: number) => Promise.resolve(bytes.subarray(start, start + length));

  test('trimmed when the first chunk matches the record, or the file is shorter than the cut', async () => {
    const { bytes } = session();
    offsets.set(MAIN, headAt(bytes, 21));
    const tail = Buffer.concat([bytes.subarray(21 * CHUNK), randomBytes(CHUNK)]);
    expect(await offsets.decide(MAIN, tail.length, reader(tail))).toBe(21);
    const rewritten = randomBytes(tail.length);
    expect(await offsets.decide(MAIN, rewritten.length, reader(rewritten))).toBe(21);
    expect(offsets.get(MAIN)).toEqual(headAt(bytes, 21));
  });

  test('whole after a crash before the rename: the record goes and the file is saved as it is', async () => {
    const { bytes, compactAt } = session();
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    const box = new Box();
    const grown = Buffer.concat([bytes, randomBytes(100)]);
    box.write(MAIN, grown);
    offsets.set(MAIN, headAt(bytes, 21));
    await settle(boxMirror(metro, box));
    expect(offsets.get(MAIN)).toBeNull();
    expect(metro.sentSeqs(MAIN, 0)).toEqual([24]);
    expect(metro.bytesOf(MAIN).equals(grown)).toBe(true);
    expect(JSON.parse(readFileSync(recordFile(), 'utf8'))).toEqual({ version: 1, files: {} });
  });

  test('a cut on top of an earlier one falls back to the earlier record when the rename never happened', async () => {
    const { bytes } = session();
    const earlier = headAt(bytes, 10);
    offsets.set(MAIN, { ...headAt(bytes, 21), previous: earlier });
    const cut = bytes.subarray(10 * CHUNK);
    expect(await offsets.decide(MAIN, cut.length, reader(cut))).toBe(10);
    expect(offsets.get(MAIN)).toEqual(earlier);
  });

  test('anything else is held: nothing sent for it, its record kept, the other files still saved', async () => {
    const { bytes } = session();
    const metro = new Metro();
    const box = new Box();
    box.write(MAIN, randomBytes(23 * CHUNK));
    box.write(WORKER, randomBytes(10));
    offsets.set(MAIN, headAt(bytes, 21));
    const m = boxMirror(metro, box);
    await settle(m);
    box.write(MAIN, randomBytes(23 * CHUNK + 5));
    await settle(m);
    expect([...metro.files.keys()]).toEqual([WORKER]);
    expect(offsets.get(MAIN)).toEqual(headAt(bytes, 21));
  });

  test('one job at a time holds the record, and a failed one does not block the next', async () => {
    const order: string[] = [];
    let release = (): void => undefined;
    const first = offsets.hold(() => new Promise<void>((resolve) => { order.push('first'); release = resolve; }));
    const failed = offsets.hold(() => { order.push('failed'); return Promise.reject(new Error('refused')); });
    const third = offsets.hold(() => { order.push('third'); return Promise.resolve(); });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual(['first']);
    release();
    await first;
    await expect(failed).rejects.toThrow('refused');
    await third;
    expect(order).toEqual(['first', 'failed', 'third']);
  });

  test('the record is version 1 and 0600; one that cannot be read holds every transcript but no file in a session folder', async () => {
    const { bytes } = session();
    offsets.set(MAIN, headAt(bytes, 21));
    expect(JSON.parse(readFileSync(recordFile(), 'utf8'))).toEqual({ version: 1, files: { [MAIN]: headAt(bytes, 21) } });
    expect(statSync(recordFile()).mode & 0o777).toBe(0o600);
    writeFileSync(recordFile(), '{"version": 1, "files": {"x');
    offsets = new SessionOffsets(recordFile);
    const metro = new Metro();
    const box = new Box();
    box.write(MAIN, randomBytes(10));
    box.write(WORKER, randomBytes(10));
    await settle(boxMirror(metro, box));
    expect([...metro.files.keys()]).toEqual([WORKER]);
    expect(() => {
      offsets.set(MAIN, headAt(bytes, 21));
    }).toThrow('cannot be read');
  });
});

describe('fetching the main session from its last compact boundary', () => {
  test('only the chunks from the boundary are written, each checked, with the record; workers come whole', async () => {
    const { bytes, compactAt } = session();
    const worker = randomBytes(CHUNK + 3);
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    metro.hold(WORKER, worker, null, 'worker');
    mainLedger();
    const deps = diskStage(dir, metro, offsets);
    expect(await stageMain(deps)).toEqual({ files: 1, bytes: bytes.length - 21 * CHUNK, incomplete: 0, later: 1 });
    await deps.settled();
    expect(readFileSync(local(MAIN)).equals(bytes.subarray(21 * CHUNK))).toBe(true);
    expect(readFileSync(local(WORKER)).equals(worker)).toBe(true);
    expect(offsets.get(MAIN)).toEqual(headAt(bytes, 21));
  });

  test('a bad chunk after the boundary writes nothing and leaves no record', async () => {
    const { bytes, compactAt } = session();
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    metro.corrupt = { path: MAIN, seq: 22 };
    mainLedger();
    expect(await stageMain(diskStage(dir, metro, offsets))).toEqual({ files: 0, bytes: 0, incomplete: 1, later: 0 });
    expect(existsSync(local(MAIN))).toBe(false);
    expect(offsets.get(MAIN)).toBeNull();
    expect(readdirSync(join(dir, 'project')).filter((name) => name.includes('.metro-'))).toEqual([]);
  });

  test('a session of 5 MiB or less, and a chat session, come whole with no record', async () => {
    const small = session(20, 18);
    const metro = new Metro();
    metro.hold(MAIN, small.bytes.subarray(0, 5 * 1024 * 1024), small.compactAt);
    mainLedger();
    await stageMain(diskStage(dir, metro, offsets));
    expect(statSync(local(MAIN)).size).toBe(5 * 1024 * 1024);
    const chat = 'c3c3c3c3-3333-4333-8333-333333333333';
    const big = session();
    metro.hold(`${chat}.jsonl`, big.bytes, big.compactAt, 'chat');
    await stageSession(diskStage(dir, metro, offsets), chat);
    expect(readFileSync(local(`${chat}.jsonl`)).equals(big.bytes)).toBe(true);
    expect(existsSync(recordFile())).toBe(false);
  });
});

describe('trimming the main session when the runner starts', () => {
  test('only the chunks Metro holds byte for byte are dropped, and doing it again changes nothing', async () => {
    const { bytes, compactAt } = session();
    const ahead = Buffer.concat([bytes, randomBytes(500)]);
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    onDisk(MAIN, ahead);
    mainLedger();
    expect(await stageMain(diskStage(dir, metro, offsets))).toEqual({ files: 0, bytes: 0, incomplete: 0, later: 0 });
    expect(readFileSync(local(MAIN)).equals(ahead.subarray(21 * CHUNK))).toBe(true);
    expect(offsets.get(MAIN)).toEqual(headAt(ahead, 21));
    const mtime = statSync(local(MAIN)).mtimeMs;
    await stageMain(diskStage(dir, metro, offsets));
    expect(statSync(local(MAIN)).mtimeMs).toBe(mtime);
    expect(offsets.get(MAIN)).toEqual(headAt(ahead, 21));
  });

  test('one different chunk, or one Metro lacks, keeps the file whole', async () => {
    const { bytes, compactAt } = session();
    const changed = Buffer.from(bytes);
    changed[5 * CHUNK + 9] = (changed[5 * CHUNK + 9] ?? 0) ^ 1;
    const metro = new Metro();
    metro.hold(MAIN, changed, compactAt);
    onDisk(MAIN, bytes);
    mainLedger();
    await stageMain(diskStage(dir, metro, offsets));
    expect(readFileSync(local(MAIN)).equals(bytes)).toBe(true);
    metro.hold(MAIN, bytes, compactAt);
    metro.files.get(MAIN)?.chunks.delete(20);
    await stageMain(diskStage(dir, metro, offsets));
    expect(readFileSync(local(MAIN)).equals(bytes)).toBe(true);
    expect(existsSync(recordFile())).toBe(false);
  });

  test('while Metro still lacks a chunk to drop, the file is not even read, so a start waits for nothing', async () => {
    const { bytes, compactAt } = session();
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    metro.files.get(MAIN)?.chunks.delete(15);
    onDisk(MAIN, bytes);
    mainLedger();
    const deps = diskStage(dir, metro, offsets);
    let streams = 0;
    const counted = { ...deps, stream: (path: string) => { streams += 1; return deps.stream(path); } };
    await stageMain(counted);
    expect(streams).toBe(0);
    expect(readFileSync(local(MAIN)).equals(bytes)).toBe(true);
    expect(existsSync(recordFile())).toBe(false);
  });

  test('a further cut starts from the earlier one and leaves a plain record', async () => {
    const { bytes, compactAt } = session();
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    onDisk(MAIN, bytes.subarray(10 * CHUNK));
    offsets.set(MAIN, headAt(bytes, 10));
    mainLedger();
    await stageMain(diskStage(dir, metro, offsets));
    expect(readFileSync(local(MAIN)).equals(bytes.subarray(21 * CHUNK))).toBe(true);
    expect(offsets.get(MAIN)).toEqual(headAt(bytes, 21));
  });

  test('a failed cut, a failed rename or no time left keeps the file as it is, and the record still tells it apart', async () => {
    const { bytes, compactAt } = session();
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    onDisk(MAIN, bytes);
    mainLedger();
    await stageMain({ ...diskStage(dir, metro, offsets), cut: () => Promise.reject(new Error('no room')) });
    await stageMain({ ...diskStage(dir, metro, offsets), replace: () => { throw new Error('no rename'); } });
    let clock = 0;
    await stageMain(diskStage(dir, metro, offsets, () => (clock += 9 * 60_000)));
    expect(readFileSync(local(MAIN)).equals(bytes)).toBe(true);
    expect(readdirSync(join(dir, 'project')).filter((name) => name.includes('.metro-'))).toEqual([]);
    expect(await offsets.decide(MAIN, bytes.length, (start, length) => Promise.resolve(bytes.subarray(start, start + length)))).toBe(0);
    expect(offsets.get(MAIN)).toBeNull();
  });
});

test('a whole file saved, trimmed at the start, appended to and saved again: Metro holds the original and the new bytes', async () => {
  const { bytes, compactAt } = session();
  const metro = new Metro();
  onDisk(MAIN, bytes);
  mainLedger();
  const m = mirrorOf(metro, { ...diskPlace(join(dir, 'project'), offsets), kinds: AS_MAIN });
  await settle(m);
  expect(metro.files.get(MAIN)?.compactAt).toBe(compactAt);
  await stageMain(diskStage(dir, metro, offsets));
  expect(statSync(local(MAIN)).size).toBe(bytes.length - 21 * CHUNK);
  const extra = randomBytes(CHUNK + 11);
  appendFileSync(local(MAIN), extra);
  await settle(m);
  expect(metro.bytesOf(MAIN).equals(Buffer.concat([bytes, extra]))).toBe(true);
  expect((await mirrorOf(metro, { ...diskPlace(join(dir, 'project'), offsets), kinds: AS_MAIN }).tick()).files).toBe(0);
});
