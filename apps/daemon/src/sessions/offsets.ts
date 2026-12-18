import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { writeSecure } from '@metro-labs/core/secure-fs';
import { SESSION_CHUNK_BYTES as CHUNK, sessionPath } from '@metro-labs/core/session-paths';

export interface Head {
  chunk: number;
  head: string;
  bytes: number;
}

export interface Offset extends Head {
  previous?: Head;
}

export type ReadAt = (start: number, length: number) => Promise<Buffer>;

const HEAD_RE = /^[0-9a-f]{64}$/;

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const settled = (): undefined => undefined;

const isCount = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function headOf(value: unknown): Head | null {
  if (!isRecord(value) || !isCount(value.chunk, 1, Number.MAX_SAFE_INTEGER) || !isCount(value.bytes, 1, CHUNK)) return null;
  return typeof value.head === 'string' && HEAD_RE.test(value.head) ? { chunk: value.chunk, head: value.head, bytes: value.bytes } : null;
}

function offsetOf(value: unknown): Offset | null {
  const head = headOf(value);
  if (head === null || !isRecord(value) || value.previous === undefined) return head;
  const previous = headOf(value.previous);
  return previous !== null && previous.chunk < head.chunk ? { ...head, previous } : null;
}

function parse(text: string): Map<string, Offset> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.files)) return null;
  const files = new Map<string, Offset>();
  for (const [path, raw] of Object.entries(value.files)) {
    const offset = offsetOf(raw);
    if (offset === null || sessionPath(path)?.kind !== 'top') return null;
    files.set(path, offset);
  }
  return files;
}

const headAt = async (read: ReadAt, start: number, size: number, head: Head): Promise<boolean> => size >= start + head.bytes && sha(await read(start, head.bytes)) === head.head;

export class SessionOffsets {
  private files: Map<string, Offset> | null | undefined;
  private readonly warned = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: () => string) {}

  hold<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work);
    this.chain = run.then(settled, settled);
    return run;
  }

  get(path: string): Offset | null {
    return this.loaded()?.get(path) ?? null;
  }

  mark(path: string): string {
    if (sessionPath(path)?.kind !== 'top') return '';
    const files = this.loaded();
    if (files === null) return 'unreadable';
    const offset = files.get(path);
    return offset === undefined ? '' : JSON.stringify(offset);
  }

  set(path: string, offset: Offset): void {
    const next = new Map(this.writable());
    next.set(path, offset);
    this.save(next);
  }

  drop(path: string): void {
    const files = this.loaded();
    if (files?.has(path) !== true) return;
    const next = new Map(files);
    next.delete(path);
    this.save(next);
  }

  async decide(path: string, size: number, read: ReadAt): Promise<number | null> {
    if (sessionPath(path)?.kind !== 'top') return 0;
    const files = this.loaded();
    if (files === null) return null;
    const offset = files.get(path);
    return offset === undefined ? 0 : this.decideFor(path, offset, size, read);
  }

  private async decideFor(path: string, offset: Offset, size: number, read: ReadAt): Promise<number | null> {
    const base = offset.previous?.chunk ?? 0;
    const cut = (offset.chunk - base) * CHUNK;
    if (size < cut || (await headAt(read, 0, size, offset))) return offset.chunk;
    if (await headAt(read, cut, size, offset)) {
      if (offset.previous === undefined) this.drop(path);
      else this.set(path, offset.previous);
      return base;
    }
    if (!this.warned.has(path)) log.warn({ chunk: offset.chunk, size }, 'sessions: a trimmed main session file matches neither its record nor the file it was cut from, so it is not saved or removed');
    this.warned.add(path);
    return null;
  }

  private writable(): Map<string, Offset> {
    const files = this.loaded();
    if (files === null) throw new Error('the record of trimmed session files cannot be read, so it is not changed');
    return files;
  }

  private loaded(): Map<string, Offset> | null {
    if (this.files !== undefined) return this.files;
    const path = this.file();
    this.files = existsSync(path) ? parse(readFileSync(path, 'utf8')) : new Map<string, Offset>();
    if (this.files === null) log.warn({}, 'sessions: the record of trimmed session files cannot be read, so no session transcript is saved, trimmed or removed until it is fixed');
    return this.files;
  }

  private save(files: Map<string, Offset>): void {
    writeSecure(this.file(), `${JSON.stringify({ version: 1, files: Object.fromEntries(files) })}\n`);
    this.files = files;
  }
}
