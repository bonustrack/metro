import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK } from '@metro-labs/core/session-paths';
import { CUT_EVERY_MS, CUT_QUIET_MS, CutRestart, type MainCut } from '../src/sessions/cut-restart.ts';
import type { KnownFile } from '../src/sessions/mirror.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import { cutDue } from '../src/sessions/trim.ts';
import { Box, Metro, mirrorOf, settle, sha } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const MAIN = `${S}.jsonl`;
const BOUNDARY = '{"type":"system","subtype":"compact_boundary"}\n';
let dir: string;
let offsets: SessionOffsets;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-cut-'));
  offsets = new SessionOffsets(() => join(dir, 'session-offsets.json'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function withBoundary(chunks: number, boundaryChunk: number): { bytes: Buffer; compactAt: number } {
  const before = randomBytes(boundaryChunk * CHUNK + 1000);
  const after = randomBytes(chunks * CHUNK - before.length + 77);
  return { bytes: Buffer.concat([before, Buffer.from(`\n${BOUNDARY}`), after]), compactAt: before.length + 1 };
}

const boxMirror = (metro: Metro, box: Box) =>
  mirrorOf(metro, { offsets, list: () => box.list(), read: (path, start, length) => box.read(path, start, length), kinds: { [S]: { kind: 'main', chat: null } } });

const known = (size: number, compactAt: number | null, seqs: number[]): KnownFile => ({ path: MAIN, size, compactAt, deleted: false, kind: 'main', chat: null, chunks: seqs.map((seq) => [seq, 'h']) });

const upTo = (to: number): number[] => Array.from({ length: to }, (_, seq) => seq);

describe('what Metro holds of the main session, as the mirror last saved it', () => {
  test('nothing while pieces wait to be sent, then the whole file in Metro\'s places with the boundary chunk to cut at', async () => {
    const { bytes, compactAt } = withBoundary(24, 21);
    const box = new Box();
    box.write(MAIN, bytes);
    const m = boxMirror(new Metro(), box);
    await m.tick();
    expect(m.settled(MAIN)).toBeNull();
    await settle(m);
    const held = m.settled(MAIN);
    expect(held).toMatchObject({ offset: 0, file: { size: bytes.length, compactAt } });
    expect(held === null ? 0 : cutDue(held.file, held.offset)).toBe(21);
    box.write(MAIN, Buffer.concat([bytes, randomBytes(10)]));
    await m.tick();
    expect(m.settled(MAIN)).not.toBeNull();
    expect(m.settled('other.jsonl')).toBeNull();
  });

  test('a trimmed file is told in whole file places, and only a boundary at least 1 MiB past the cut is due', async () => {
    const { bytes, compactAt } = withBoundary(24, 21);
    const metro = new Metro();
    metro.hold(MAIN, bytes, compactAt);
    const box = new Box();
    const tail = bytes.subarray(21 * CHUNK);
    box.write(MAIN, tail);
    offsets.set(MAIN, { chunk: 21, head: sha(tail.subarray(0, CHUNK)), bytes: CHUNK });
    const m = boxMirror(metro, box);
    await settle(m);
    const first = m.settled(MAIN);
    expect(first).toMatchObject({ offset: 21, file: { size: bytes.length, compactAt } });
    expect(first === null ? -1 : cutDue(first.file, first.offset)).toBe(0);
    const more = Buffer.concat([randomBytes(4 * CHUNK), Buffer.from(`\n${BOUNDARY}`), randomBytes(CHUNK)]);
    box.write(MAIN, Buffer.concat([tail, more]));
    await settle(m);
    const later = m.settled(MAIN);
    const boundary = bytes.length + 4 * CHUNK + 1;
    expect(later?.file.compactAt).toBe(boundary);
    expect(later === null ? 0 : cutDue(later.file, later.offset)).toBe(Math.floor(boundary / CHUNK));
  });
});

describe('when a cut is due', () => {
  test('only above 5 MiB, with a boundary, at least four chunks past the offset, and every chunk before it in Metro', () => {
    expect(cutDue(known(30 * CHUNK, 25 * CHUNK + 9, upTo(30)), 0)).toBe(25);
    expect(cutDue(known(30 * CHUNK, 25 * CHUNK + 9, upTo(30)), 21)).toBe(25);
    expect(cutDue(known(30 * CHUNK, 25 * CHUNK + 9, upTo(30)), 22)).toBe(0);
    expect(cutDue(known(30 * CHUNK, null, upTo(30)), 0)).toBe(0);
    expect(cutDue(known(20 * CHUNK, 15 * CHUNK, upTo(20)), 0)).toBe(0);
    expect(cutDue(known(30 * CHUNK, 25 * CHUNK + 9, upTo(30).filter((seq) => seq !== 23)), 21)).toBe(0);
    expect(cutDue(known(30 * CHUNK, 25 * CHUNK + 9, upTo(30).filter((seq) => seq !== 3)), 21)).toBe(25);
  });
});

describe('restarting an idle session so the server keeps only its last part', () => {
  const t = 1_000_000_000;

  test('the agent must stay idle for two minutes, and any work starts the wait again', () => {
    const cut: MainCut = { session: S, chunk: 25, chunks: 4 };
    const restart = new CutRestart(() => cut);
    expect(restart.wanted(S, t)).toBe(false);
    expect(restart.wanted(S, t + CUT_QUIET_MS - 1)).toBe(false);
    expect(restart.wanted(null, t + CUT_QUIET_MS)).toBe(false);
    expect(restart.wanted(S, t + CUT_QUIET_MS + 1)).toBe(false);
    expect(restart.wanted(S, t + 2 * CUT_QUIET_MS + 1)).toBe(true);
  });

  test('once per boundary and once an hour at most, so a cut that fails never loops', () => {
    let cut: MainCut | null = { session: S, chunk: 25, chunks: 4 };
    const restart = new CutRestart(() => cut);
    restart.wanted(S, t);
    expect(restart.wanted(S, t + CUT_QUIET_MS)).toBe(true);
    restart.wanted(S, t + CUT_QUIET_MS + 1);
    expect(restart.wanted(S, t + 2 * CUT_QUIET_MS + CUT_EVERY_MS)).toBe(false);
    cut = { session: S, chunk: 31, chunks: 10 };
    expect(restart.wanted(S, t + CUT_QUIET_MS + CUT_EVERY_MS - 1)).toBe(false);
    expect(restart.wanted(S, t + 2 * CUT_QUIET_MS + CUT_EVERY_MS)).toBe(true);
  });

  test('nothing for another session than the one the runner holds, or with no cut due', () => {
    let cut: MainCut | null = { session: 'aaaaaaaa-1111-4222-8333-444455556666', chunk: 25, chunks: 4 };
    const restart = new CutRestart(() => cut);
    restart.wanted(S, t);
    expect(restart.wanted(S, t + CUT_QUIET_MS)).toBe(false);
    cut = null;
    expect(restart.wanted(S, t + CUT_QUIET_MS + 1)).toBe(false);
  });
});
