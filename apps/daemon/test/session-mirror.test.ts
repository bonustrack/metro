import { afterEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { changeMark, existsAsync, listTree, readRange, readRangeAsync, treeOf } from '../src/agent-user/agent-fs.ts';
import { LedgerWatch } from '../src/sessions/ledger.ts';
import { REQUEST_BYTES, type TopKind } from '../src/sessions/mirror.ts';
import { SessionOffsets } from '../src/sessions/offsets.ts';
import { kindOf, listProject } from '../src/sessions/start.ts';
import { Box, Metro, mirrorOf, settle } from './session-world.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const MAIN = `${S}.jsonl`;
const OTHER = 'c2f0c2d4-1111-4222-8333-444455556666';
const sessionDirs: string[] = [];

afterEach(() => {
  for (const dir of sessionDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(kinds: Record<string, { kind: TopKind; chat: string | null }> = {}) {
  const box = new Box();
  const metro = new Metro();
  const dir = mkdtempSync(join(tmpdir(), 'metro-mirror-'));
  sessionDirs.push(dir);
  const offsets = new SessionOffsets(() => join(dir, 'session-offsets.json'));
  const mirror = () => mirrorOf(metro, { offsets, list: () => box.list(), read: (path, start, length) => box.read(path, start, length), kinds });
  return { box, metro, mirror };
}

describe('saving what Claude Code writes', () => {
  test('a new file is sent whole, and Metro ends up with the same bytes', async () => {
    const { box, metro, mirror } = setup({ [S]: { kind: 'main', chat: null } });
    const file = Buffer.concat([Buffer.from('{"type":"user"}\n'), randomBytes(2 * CHUNK + 5)]);
    box.write(MAIN, file);
    const m = mirror();
    await settle(m);
    expect(metro.bytesOf(MAIN)).toEqual(file);
    expect(metro.files.get(MAIN)).toMatchObject({ size: file.length, kind: 'main', title: 'first prompt' });
  });

  test('an append sends only the last chunk and what follows it', async () => {
    const { box, metro, mirror } = setup();
    const file = randomBytes(3 * CHUNK + 100);
    box.write(MAIN, file);
    const m = mirror();
    await settle(m);
    const grown = Buffer.concat([file, randomBytes(CHUNK)]);
    box.write(MAIN, grown);
    await m.tick();
    expect(metro.sentSeqs(MAIN)).toEqual([3, 4]);
    expect(metro.bytesOf(MAIN)).toEqual(grown);
  });

  test('a rewrite before the end is found, and only the chunks that changed are sent again', async () => {
    const { box, metro, mirror } = setup();
    const file = randomBytes(4 * CHUNK + 10);
    box.write(MAIN, file);
    const m = mirror();
    await settle(m);
    const changed = Buffer.from(file);
    changed[CHUNK + 7] = (changed[CHUNK + 7] ?? 0) ^ 0xff;
    const rewritten = Buffer.concat([changed.subarray(0, 4 * CHUNK + 5), randomBytes(50)]);
    box.write(MAIN, rewritten);
    await settle(m);
    expect(metro.saves.slice(1).flatMap((_, i) => metro.sentSeqs(MAIN, i + 1)).sort()).toEqual([1, 4]);
    expect(metro.bytesOf(MAIN)).toEqual(rewritten);
  });

  test('a file that shrinks is compared from the start and Metro drops what lies past its end', async () => {
    const { box, metro, mirror } = setup();
    const file = randomBytes(3 * CHUNK);
    box.write(MAIN, file);
    const m = mirror();
    await settle(m);
    const shorter = file.subarray(0, CHUNK + 3);
    box.write(MAIN, shorter);
    await settle(m);
    expect(metro.bytesOf(MAIN)).toEqual(shorter);
    expect(metro.files.get(MAIN)?.chunks.size).toBe(2);
  });

  test('a large file goes in requests of at most 4 MiB and nothing is read twice', async () => {
    const { box, metro, mirror } = setup();
    const file = randomBytes(20 * 1024 * 1024 + 3);
    box.write(MAIN, file);
    const m = mirror();
    const ticks = await settle(m);
    expect(ticks).toBeGreaterThanOrEqual(5);
    for (const save of metro.saves) expect(save.flatMap((f) => f.chunks).reduce((n, c) => n + Buffer.from(c.data, 'base64').length, 0)).toBeLessThanOrEqual(REQUEST_BYTES);
    expect(metro.bytesOf(MAIN)).toEqual(file);
    expect(box.reads).toBe(Math.ceil(chunkCount(file.length) / 16));
  });

  test('after a restart a file Metro already holds is not sent again', async () => {
    const { box, metro, mirror } = setup();
    const file = randomBytes(2 * CHUNK + 1);
    box.write(MAIN, file);
    await settle(mirror());
    const before = metro.saves.length;
    const again = mirror();
    expect((await again.tick()).files).toBe(0);
    expect(metro.saves.length).toBe(before);
    box.write(MAIN, Buffer.concat([file, Buffer.from('x')]));
    await again.tick();
    expect(metro.sentSeqs(MAIN)).toEqual([2]);
  });

  test('a failed save keeps everything to send for the next pass', async () => {
    const { box, metro, mirror } = setup();
    box.write(MAIN, randomBytes(CHUNK + 1));
    const m = mirror();
    metro.failNext = true;
    expect(m.tick()).rejects.toThrow('unavailable');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await settle(m);
    expect(metro.bytesOf(MAIN)).toEqual(box.files.get(MAIN)?.bytes ?? Buffer.alloc(0));
  });
});

describe('what Metro answers', () => {
  test('a deleted file is never sent again, and a refused one only once it changes', async () => {
    const { box, metro, mirror } = setup();
    const other = `${S}/tool-results/out.txt`;
    metro.deleted.add(MAIN);
    metro.refuse.add(other);
    box.write(MAIN, Buffer.from('main'));
    box.write(other, Buffer.from('out'));
    const m = mirror();
    expect(await m.tick()).toMatchObject({ refused: 1 });
    expect(await m.tick()).toMatchObject({ files: 0, refused: 0 });
    box.write(MAIN, Buffer.from('main again'));
    box.write(other, Buffer.from('out again'));
    metro.refuse.clear();
    await m.tick();
    expect(metro.saves.at(-1)?.map((f) => f.path)).toEqual([other]);
  });

  test('a file Metro refused is sent whole once it changes, not only from where it was when refused', async () => {
    const { box, metro, mirror } = setup();
    metro.refuse.add(MAIN);
    box.write(MAIN, randomBytes(10 * CHUNK + 5));
    const m = mirror();
    expect(await m.tick()).toMatchObject({ refused: 1 });
    metro.refuse.clear();
    box.write(MAIN, Buffer.concat([box.files.get(MAIN)?.bytes ?? Buffer.alloc(0), randomBytes(3 * CHUNK)]));
    await settle(m);
    expect(metro.bytesOf(MAIN).equals(box.files.get(MAIN)?.bytes ?? Buffer.alloc(0))).toBe(true);
  });

  test('pieces Metro lacks below the size it holds are sent on a fresh start, and only those', async () => {
    const { box, metro, mirror } = setup();
    const bytes = randomBytes(10 * CHUNK + 9);
    box.write(MAIN, bytes);
    metro.files.set(MAIN, { size: bytes.length, chunks: new Map([7, 8, 9, 10].map((seq) => [seq, bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK)])), kind: 'other', chat: null, compactAt: null });
    await settle(mirror());
    expect(metro.bytesOf(MAIN).equals(bytes)).toBe(true);
    expect(metro.saves.flatMap((files) => files.flatMap((f) => f.chunks.map((c) => c.seq))).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  test('a session that becomes a chat is told to Metro without sending its bytes again', async () => {
    const kinds: Record<string, { kind: TopKind; chat: string | null }> = {};
    const { box, metro, mirror } = setup(kinds);
    box.write(MAIN, Buffer.from('{}\n'));
    const m = mirror();
    await settle(m);
    kinds[S] = { kind: 'chat', chat: 'chat0000001' };
    expect((await m.tick()).files).toBe(1);
    expect(metro.saves.at(-1)).toEqual([{ path: MAIN, size: 3, kind: 'chat', chat: 'chat0000001', chunks: [] }]);
    expect((await m.tick()).files).toBe(0);
  });

  test('a session the daemon does not know keeps the kind and chat Metro holds, so a restart never makes a chat session other', async () => {
    const { box, metro, mirror } = setup();
    const bytes = Buffer.from('{"type":"user"}\n');
    box.write(MAIN, bytes);
    metro.files.set(MAIN, { size: bytes.length, chunks: new Map([[0, bytes]]), kind: 'chat', chat: 'chat0000001', compactAt: null });
    const m = mirror();
    expect((await m.tick()).files).toBe(0);
    box.write(MAIN, Buffer.concat([bytes, Buffer.from('{"type":"assistant"}\n')]));
    expect((await m.tick()).files).toBe(1);
    expect(metro.saves.at(-1)?.[0]).toMatchObject({ path: MAIN, kind: 'chat', chat: 'chat0000001' });
    expect(metro.files.get(MAIN)).toMatchObject({ kind: 'chat', chat: 'chat0000001' });
    const fresh = Buffer.from('{"type":"user"}\n');
    box.write(`${OTHER}.jsonl`, fresh);
    await settle(m);
    expect(metro.files.get(`${OTHER}.jsonl`)).toMatchObject({ kind: 'other', chat: null });
  });

  test('a session Metro holds as main that is no longer the main session becomes other once it changes, as before', async () => {
    const { box, metro, mirror } = setup();
    const bytes = Buffer.from('{"type":"user"}\n');
    box.write(MAIN, bytes);
    metro.files.set(MAIN, { size: bytes.length, chunks: new Map([[0, bytes]]), kind: 'main', chat: null, compactAt: null });
    const m = mirror();
    await m.tick();
    box.write(MAIN, Buffer.concat([bytes, Buffer.from('{"type":"assistant"}\n')]));
    await settle(m);
    expect(metro.files.get(MAIN)).toMatchObject({ kind: 'other', chat: null });
  });

  test('only session paths are listed, and the last compact boundary is reported', async () => {
    const { box, metro, mirror } = setup();
    box.write('notes.txt', Buffer.from('not a session'));
    box.write(`${S}/../escape.jsonl`, Buffer.from('x'));
    const head = '{"type":"user"}\n';
    const body = `${head}{"type":"system","subtype":"compact_boundary"}\n{"type":"user"}\n`;
    box.write(MAIN, Buffer.from(body));
    await settle(mirror());
    expect([...metro.files.keys()]).toEqual([MAIN]);
    expect(metro.files.get(MAIN)?.compactAt).toBe(head.length);
  });
});

describe('the parts around the mirror', () => {
  test('the main session and a chat session are told apart, and any other session is not known', () => {
    const chats = new Map([['chat-session', 'chat0000001']]);
    expect(kindOf('main-session', 'main-session', (s) => chats.get(s) ?? null)).toEqual({ kind: 'main', chat: null });
    expect(kindOf('chat-session', 'main-session', (s) => chats.get(s) ?? null)).toEqual({ kind: 'chat', chat: 'chat0000001' });
    expect(kindOf('old-session', null, (s) => chats.get(s) ?? null)).toBeNull();
  });

  test('the ledger is sent once per change, never when unreadable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-ledger-'));
    try {
      const path = join(dir, 'agent-session.json');
      const sent: unknown[] = [];
      const watch = new LedgerWatch(() => path);
      const send = (ledger: Record<string, unknown>) => {
        sent.push(ledger);
        return Promise.resolve();
      };
      expect(await watch.sync(send)).toBe(false);
      writeFileSync(path, JSON.stringify({ sessionId: S, unanswered: [] }));
      expect(await watch.sync(send)).toBe(true);
      expect(await watch.sync(send)).toBe(false);
      expect(watch.mainSession()).toBe(S);
      writeFileSync(path, '{"sessionId": "half');
      expect(await watch.sync(send)).toBe(false);
      expect(sent).toEqual([{ sessionId: S, unanswered: [] }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a ledger whose send failed is sent again at the next pass, though the file did not change', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-ledger-'));
    try {
      const path = join(dir, 'agent-session.json');
      const watch = new LedgerWatch(() => path);
      writeFileSync(path, JSON.stringify({ sessionId: S }));
      await expect(watch.sync(() => Promise.reject(new Error('Metro is down')))).rejects.toThrow('Metro is down');
      const sent: unknown[] = [];
      const send = (ledger: Record<string, unknown>) => {
        sent.push(ledger);
        return Promise.resolve();
      };
      expect(await watch.sync(send)).toBe(true);
      expect(await watch.sync(send)).toBe(false);
      writeFileSync(`${path}.tmp`, JSON.stringify({ sessionId: OTHER }));
      renameSync(`${path}.tmp`, path);
      expect(await watch.sync(send)).toBe(true);
      expect(sent).toEqual([{ sessionId: S }, { sessionId: OTHER }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a change mark stays while a file is untouched, moves when it is replaced or grows, and says when it is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-mark-'));
    try {
      const path = join(dir, 'agent-status.json');
      expect(changeMark(path)).toBe('absent');
      writeFileSync(path, 'one');
      const first = changeMark(path);
      expect(first).not.toBeNull();
      expect(changeMark(path)).toBe(first);
      writeFileSync(`${path}.tmp`, 'two');
      renameSync(`${path}.tmp`, path);
      const second = changeMark(path);
      expect(second).not.toBe(first);
      writeFileSync(path, 'three');
      expect(changeMark(path)).not.toBe(second);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the reads that do not wait answer like the ones that do', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-reads-'));
    try {
      const path = join(dir, MAIN);
      writeFileSync(path, 'abcdef');
      expect((await readRangeAsync(path, 2, 3)).toString()).toBe('cde');
      expect((await readRangeAsync(path, 2, 3)).equals(readRange(path, 2, 3))).toBe(true);
      expect((await readRangeAsync(path, 10, 3)).length).toBe(0);
      await expect(readRangeAsync(join(dir, 'none'), 0, 1)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await existsAsync(path)).toBe(true);
      expect(await existsAsync(join(dir, 'none'))).toBe(false);
      await expect(listTree(join(dir, 'none'), 3)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await listProject(join(dir, 'none'))).toEqual([]);
      writeFileSync(join(dir, `${MAIN}.metro-AbC123`), 'half written');
      expect((await listProject(dir)).map((file) => file.path)).toEqual([MAIN]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the project folder is listed to three levels, files only, links skipped', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-tree-'));
    try {
      mkdirSync(join(dir, S, 'subagents'), { recursive: true });
      writeFileSync(join(dir, MAIN), 'a');
      writeFileSync(join(dir, S, 'subagents', 'agent-a1.jsonl'), 'bb');
      symlinkSync('/etc/hosts', join(dir, S, 'subagents', 'agent-a2.jsonl'));
      const listed = (await listTree(dir, 3)).map((f) => [f.path, f.size]).sort();
      expect(listed).toEqual([[MAIN, 1], [`${S}/subagents/agent-a1.jsonl`, 2]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a find listing is read field by field, and a broken entry is skipped', () => {
    const out = Buffer.from(`${MAIN}\x0012\x001700000000.5\x00bad\x00x\x001\x00${S}/tool-results/r\x003\x001700000001.25\x00`);
    expect(treeOf(out)).toEqual([
      { path: MAIN, size: 12, mtimeMs: 1_700_000_000_500 },
      { path: `${S}/tool-results/r`, size: 3, mtimeMs: 1_700_000_001_250 },
    ]);
  });
});
