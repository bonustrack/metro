import { createHash } from 'node:crypto';
import { chunkCount } from '@metro-labs/core/session-paths';
import type { KnownFile } from './mirror.js';

export interface FileAsk {
  path: string;
  from: number;
}

export interface FetchedChunk {
  seq: number;
  data: Buffer;
}

export interface FetchedFile {
  path: string;
  gone: boolean;
  chunks: FetchedChunk[];
}

export type FetchFiles = (asks: FileAsk[]) => Promise<FetchedFile[]>;

export interface Wanted {
  file: KnownFile;
  from: number;
}

interface Got {
  chunks: FetchedChunk[];
  gone: boolean;
  last: boolean;
}

const ASKS_MAX = 256;

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export class ChunkFetch<W extends Wanted = Wanted> {
  readonly incomplete = new Set<string>();
  private readonly got = new Map<string, Got>();

  constructor(private readonly fetch: FetchFiles, readonly wanted: readonly W[]) {}

  async *chunks(index: number): AsyncGenerator<Buffer> {
    const want = this.wanted[index];
    if (want === undefined) return;
    const hashes = new Map(want.file.chunks);
    const end = chunkCount(want.file.size);
    for (let next = want.from; next < end; ) {
      const got = this.got.get(want.file.path) ?? (await this.pull(index, next));
      this.got.delete(want.file.path);
      const before = next;
      for (const chunk of got.chunks) {
        if (chunk.seq !== next || hashes.get(next) !== sha(chunk.data)) break;
        next += 1;
        yield chunk.data;
      }
      if (next < end && !this.continues(got, next - before)) {
        this.incomplete.add(want.file.path);
        throw new Error('a chunk in Metro is missing or does not match its hash');
      }
    }
  }

  private continues(got: Got, taken: number): boolean {
    return !got.gone && got.last && taken > 0 && taken === got.chunks.length;
  }

  private async pull(index: number, next: number): Promise<Got> {
    const path = this.wanted[index]?.file.path ?? '';
    const asks: FileAsk[] = [{ path, from: next }];
    for (const want of this.wanted.slice(index + 1)) {
      if (asks.length >= ASKS_MAX) break;
      if (!this.got.has(want.file.path)) asks.push({ path: want.file.path, from: want.from });
    }
    const answer = await this.fetch(asks);
    const taken = answer.findIndex((file, i) => file.path !== asks[i]?.path || (i > 0 && !file.gone && file.chunks.length === 0));
    const listed = taken < 0 ? answer : answer.slice(0, taken);
    listed.forEach((file, i) => {
      this.got.set(file.path, { chunks: file.chunks, gone: file.gone, last: i === listed.length - 1 });
    });
    return this.got.get(path) ?? { chunks: [], gone: true, last: true };
  }
}
