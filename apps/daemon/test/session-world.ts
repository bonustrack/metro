import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { readRangeAsync } from '../src/agent-user/agent-fs.ts';
import { cutHomeFile, receiveNewHomeFile, replaceHomeFile } from '../src/agent-user/home-fs.ts';
import type { FetchedFile, FileAsk } from '../src/sessions/fetch.ts';
import { SessionMirror, type KnownFile, type SaveOutcome, type SentFile, type TopKind } from '../src/sessions/mirror.ts';
import type { SessionOffsets } from '../src/sessions/offsets.ts';
import { fetchWanted, type StageDeps } from '../src/sessions/stage.ts';
import { listProject, presentOf } from '../src/sessions/start.ts';

export const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

export class Box {
  files = new Map<string, { bytes: Buffer; mtimeMs: number }>();
  reads = 0;
  private clock = 1;

  write(path: string, bytes: Buffer): void {
    this.files.set(path, { bytes, mtimeMs: (this.clock += 1) });
  }

  list() {
    return Promise.resolve([...this.files].map(([path, f]) => ({ path, size: f.bytes.length, mtimeMs: f.mtimeMs })));
  }

  read(path: string, start: number, length: number): Promise<Buffer> {
    this.reads += 1;
    return Promise.resolve(Buffer.from(this.files.get(path)?.bytes.subarray(start, start + length) ?? Buffer.alloc(0)));
  }
}

interface Kept {
  size: number;
  chunks: Map<number, Buffer>;
  kind: string;
  chat: string | null;
  compactAt: number | null;
  title?: string;
}

export class Metro {
  files = new Map<string, Kept>();
  deleted = new Set<string>();
  refuse = new Set<string>();
  saves: SentFile[][] = [];
  failNext = false;
  corrupt: { path: string; seq: number } | null = null;
  fetches = 0;
  listsEmpty = false;

  hold(path: string, bytes: Buffer, compactAt: number | null = null, kind = 'main'): void {
    const chunks = new Map(Array.from({ length: chunkCount(bytes.length) }, (_, seq): [number, Buffer] => [seq, Buffer.from(bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK))]));
    this.files.set(path, { size: bytes.length, chunks, kind, chat: null, compactAt });
  }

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

  readFiles(asks: FileAsk[], budget = 5 * 1024 * 1024): FetchedFile[] {
    this.fetches += 1;
    const out: FetchedFile[] = [];
    const left = { bytes: budget, taken: 0 };
    for (const ask of asks) {
      const f = this.files.get(ask.path);
      if (f === undefined || this.deleted.has(ask.path)) {
        out.push({ path: ask.path, gone: true, chunks: [] });
        continue;
      }
      const taken = left.taken;
      const { chunks, cut } = this.slice(ask.path, f, ask.from, left);
      if (cut && taken === left.taken && !this.listsEmpty) break;
      out.push({ path: ask.path, gone: false, chunks });
      if (cut) break;
    }
    return out;
  }

  private slice(path: string, f: Kept, from: number, left: { bytes: number; taken: number }): { chunks: { seq: number; data: Buffer }[]; cut: boolean } {
    const chunks: { seq: number; data: Buffer }[] = [];
    for (let seq = from; seq < chunkCount(f.size); seq += 1) {
      const size = Math.min(CHUNK, f.size - seq * CHUNK);
      if (size > left.bytes && left.taken > 0) return { chunks, cut: true };
      left.bytes -= size;
      left.taken += 1;
      const kept = f.chunks.get(seq);
      if (kept === undefined) continue;
      const data = Buffer.from(kept);
      if (this.corrupt?.path === path && this.corrupt.seq === seq) data[0] = (data[0] ?? 0) ^ 0xff;
      chunks.push({ seq, data });
    }
    return { chunks, cut: false };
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

export interface MirrorPlace {
  offsets: SessionOffsets;
  list: () => Promise<{ path: string; size: number; mtimeMs: number }[]>;
  read: (path: string, start: number, length: number) => Promise<Buffer>;
  kinds?: Record<string, { kind: TopKind; chat: string | null }>;
}

export function mirrorOf(metro: Metro, place: MirrorPlace): SessionMirror {
  return new SessionMirror({
    offsets: place.offsets,
    list: place.list,
    read: place.read,
    known: (paths) => Promise.resolve(metro.known(paths)),
    save: (files) => {
      try {
        return Promise.resolve(metro.save(files));
      } catch (err) {
        return Promise.reject(err as Error);
      }
    },
    kindOf: (session) => place.kinds?.[session] ?? null,
    titleOf: (head) => (head.toString('utf8').startsWith('{"type":"user"') ? 'first prompt' : null),
  });
}

export const diskPlace = (root: string, offsets: SessionOffsets): MirrorPlace => ({
  offsets,
  list: () => listProject(root),
  read: (path, start, length) => readRangeAsync(join(root, path), start, length),
});

export async function settle(mirror: SessionMirror): Promise<number> {
  let ticks = 0;
  while ((await mirror.tick()).files > 0) ticks += 1;
  return ticks;
}

export interface DiskStage extends StageDeps {
  settled: () => Promise<void>;
}

export function diskStage(dir: string, metro: Metro, offsets: SessionOffsets, now = () => Date.now()): DiskStage {
  const runs: Promise<unknown>[] = [];
  const deps: DiskStage = {
    root: () => join(dir, 'project'),
    offsets,
    ledgerPath: () => join(dir, '.metro', 'agent-session.json'),
    files: (session) => Promise.resolve(metro.known([...metro.files.keys()].filter((p) => p.startsWith(session)))),
    fetch: (asks) => Promise.resolve(metro.readFiles(asks)),
    ledger: () => Promise.resolve(null),
    exists: (path) => Promise.resolve(existsSync(path)),
    present: (session) => presentOf(join(dir, 'project'), session),
    readText: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, source, size) => receiveNewHomeFile(path, source, size, 0o600, null),
    writeText: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    },
    stat: (path) => (existsSync(path) ? { size: statSync(path).size, mtimeMs: statSync(path).mtimeMs } : null),
    read: (path, start, length) => readRangeAsync(path, start, length),
    stream: (path) => createReadStream(path),
    cut: (path, from, size) => cutHomeFile(path, from, size, null),
    replace: (temp, path) => {
      replaceHomeFile(temp, path, null);
    },
    discard: (temp) => {
      rmSync(temp, { force: true });
    },
    now,
    later: (_session, wanted) => {
      const run = fetchWanted(deps, wanted);
      run.catch(() => undefined);
      runs.push(run);
    },
    wait: () => Promise.resolve(),
    settled: async () => {
      await Promise.all(runs);
    },
  };
  return deps;
}
