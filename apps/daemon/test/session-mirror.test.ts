import { describe, expect, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { listTree, treeOf } from '../src/agent-user/agent-fs.ts';
import { LedgerWatch } from '../src/sessions/ledger.ts';
import { REQUEST_BYTES, SessionMirror, type KnownFile, type SaveOutcome, type SentFile, type TopKind } from '../src/sessions/mirror.ts';
import { kindOf } from '../src/sessions/start.ts';

const S = 'b1f0c2d4-1111-4222-8333-444455556666';
const MAIN = `${S}.jsonl`;
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

class Box {
  files = new Map<string, { bytes: Buffer; mtimeMs: number }>();
  reads = 0;
  private clock = 1;

  write(path: string, bytes: Buffer): void {
    this.files.set(path, { bytes, mtimeMs: (this.clock += 1) });
  }

  list() {
    return [...this.files].map(([path, f]) => ({ path, size: f.bytes.length, mtimeMs: f.mtimeMs }));
  }

  read(path: string, start: number, length: number): Buffer {
    this.reads += 1;
    return Buffer.from(this.files.get(path)?.bytes.subarray(start, start + length) ?? Buffer.alloc(0));
  }
}

class Metro {
  files = new Map<string, { size: number; chunks: Map<number, Buffer>; kind: string; chat: string | null; compactAt: number | null; title?: string }>();
  deleted = new Set<string>();
  refuse = new Set<string>();
  saves: SentFile[][] = [];
  failNext = false;

  known(paths: string[]): KnownFile[] {
    return paths.flatMap((path) => {
      const f = this.files.get(path);
      if (f === undefined) return [];
      return [{ path, size: f.size, compactAt: f.compactAt, deleted: this.deleted.has(path), kind: f.kind, chat: f.chat, chunks: [...f.chunks].sort((a, b) => a[0] - b[0]).map(([seq, b]): [number, string] => [seq, sha(b)]) }];
    });
  }

  save(files: SentFile[]): SaveOutcome[] {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('api.metro.box is unavailable');
    }
    this.saves.push(files);
    return files.map((file) => {
      if (this.deleted.has(file.path)) return { path: file.path, deleted: true };
      if (this.refuse.has(file.path)) return { path: file.path, refused: 'over the limit' };
      const kept = this.files.get(file.path) ?? { size: 0, chunks: new Map<number, Buffer>(), kind: 'other', chat: null, compactAt: null };
      for (const c of file.chunks) kept.chunks.set(c.seq, Buffer.from(c.data, 'base64'));
      for (const seq of [...kept.chunks.keys()]) if (seq >= chunkCount(file.size)) kept.chunks.delete(seq);
      kept.size = file.size;
      if (file.kind !== undefined) Object.assign(kept, { kind: file.kind, chat: file.chat ?? null });
      kept.compactAt = file.compactAt ?? null;
      if (file.title !== undefined) kept.title = file.title;
      this.files.set(file.path, kept);
      return { path: file.path, size: file.size };
    });
  }

  bytesOf(path: string): Buffer {
    const f = this.files.get(path);
    if (f === undefined) return Buffer.alloc(0);
    return Buffer.concat(Array.from({ length: chunkCount(f.size) }, (_, seq) => f.chunks.get(seq) ?? Buffer.alloc(0)));
  }

  sentSeqs(path: string, save = this.saves.length - 1): number[] {
    return (this.saves[save] ?? []).filter((f) => f.path === path).flatMap((f) => f.chunks.map((c) => c.seq));
  }
}

function setup(kinds: Record<string, { kind: TopKind; chat: string | null }> = {}) {
  const box = new Box();
  const metro = new Metro();
  const mirror = () =>
    new SessionMirror({
      list: () => box.list(),
      read: (path, start, length) => box.read(path, start, length),
      known: (paths) => Promise.resolve(metro.known(paths)),
      save: (files) => {
        try {
          return Promise.resolve(metro.save(files));
        } catch (err) {
          return Promise.reject(err as Error);
        }
      },
      kindOf: (session) => kinds[session] ?? { kind: 'other', chat: null },
      titleOf: (head) => (head.toString('utf8').startsWith('{"type":"user"') ? 'first prompt' : null),
    });
  return { box, metro, mirror };
}

async function settle(mirror: SessionMirror): Promise<number> {
  let ticks = 0;
  while ((await mirror.tick()).files > 0) ticks += 1;
  return ticks;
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
  test('the main session, a chat session and any other are told apart', () => {
    const chats = new Map([['chat-session', 'chat0000001']]);
    expect(kindOf('main-session', 'main-session', (s) => chats.get(s) ?? null)).toEqual({ kind: 'main', chat: null });
    expect(kindOf('chat-session', 'main-session', (s) => chats.get(s) ?? null)).toEqual({ kind: 'chat', chat: 'chat0000001' });
    expect(kindOf('old-session', null, (s) => chats.get(s) ?? null)).toEqual({ kind: 'other', chat: null });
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

  test('the project folder is listed to three levels, files only, links skipped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-tree-'));
    try {
      mkdirSync(join(dir, S, 'subagents'), { recursive: true });
      writeFileSync(join(dir, MAIN), 'a');
      writeFileSync(join(dir, S, 'subagents', 'agent-a1.jsonl'), 'bb');
      symlinkSync('/etc/hosts', join(dir, S, 'subagents', 'agent-a2.jsonl'));
      const listed = listTree(dir, 3).map((f) => [f.path, f.size]).sort();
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
