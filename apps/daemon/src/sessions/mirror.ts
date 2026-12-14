import { createHash } from 'node:crypto';
import { SESSION_CHUNK_BYTES as CHUNK, chunkCount, sessionPath } from '@metro-labs/core/session-paths';

export const REQUEST_BYTES = 4 * 1024 * 1024;
const CHUNKS_PER_FILE = 16;
const FILES_PER_REQUEST = 64;
const PATHS_PER_ASK = 256;
const READS_PER_TICK = 4;
const COMPACT_MARK = '"subtype":"compact_boundary"';

export type TopKind = 'main' | 'chat' | 'other';

export interface ListedFile {
  path: string;
  size: number;
  mtimeMs: number;
}

export interface KnownFile {
  path: string;
  size: number;
  compactAt: number | null;
  deleted: boolean;
  kind: string;
  chat: string | null;
  chunks: [number, string][];
}

export interface SentFile {
  path: string;
  size: number;
  kind?: TopKind;
  chat?: string;
  compactAt?: number;
  title?: string;
  chunks: { seq: number; data: string }[];
}

export interface SaveOutcome {
  path: string;
  size?: number;
  deleted?: boolean;
  refused?: string;
}

export interface OffsetBook {
  mark: (path: string) => string;
  decide: (path: string, size: number, read: (start: number, length: number) => Buffer) => number | null;
}

export interface MirrorDeps {
  offsets: OffsetBook;
  list: () => ListedFile[];
  read: (path: string, start: number, length: number) => Buffer;
  known: (paths: string[]) => Promise<KnownFile[]>;
  save: (files: SentFile[]) => Promise<SaveOutcome[]>;
  kindOf: (session: string) => { kind: TopKind; chat: string | null } | null;
  titleOf: (head: Buffer) => string | null;
}

interface FileState {
  size: number;
  hashes: string[];
  compactAt: number | null;
  kind: string;
  chat: string | null;
  deleted: boolean;
  refused: boolean;
  held: boolean;
  offset: number;
  mark: string;
  seenSize: number;
  seenMtime: number;
  todo: Set<number>;
  verify: Anchor | null;
  local: Map<number, { length: number; hash: string }>;
}

interface Anchor {
  seq: number;
  length: number;
  hash: string;
}

interface Pending {
  file: ListedFile;
  sent: SentFile;
  hashes: Map<number, string>;
}

export interface TickResult {
  files: number;
  chunks: number;
  bytes: number;
  refused: number;
}

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

function compactIn(bytes: Buffer, start: number, fileStart: boolean): number | null {
  const at = bytes.lastIndexOf(COMPACT_MARK);
  if (at < 0) return null;
  const line = bytes.lastIndexOf('\n', at);
  if (line >= 0) return start + line + 1;
  return fileStart ? 0 : null;
}

export function shifted(known: KnownFile, offset: number): KnownFile {
  if (offset === 0) return known;
  const start = offset * CHUNK;
  const compactAt = known.compactAt !== null && known.compactAt >= start ? known.compactAt - start : null;
  const chunks = known.chunks.flatMap(([seq, hash]): [number, string][] => (seq >= offset ? [[seq - offset, hash]] : []));
  return { ...known, size: Math.max(0, known.size - start), compactAt, chunks };
}

function inMetro(sent: SentFile, offset: number): SentFile {
  if (offset === 0) return sent;
  const start = offset * CHUNK;
  const { compactAt, ...rest } = sent;
  return { ...rest, size: sent.size + start, ...(compactAt === undefined ? {} : { compactAt: compactAt + start }), chunks: sent.chunks.map((chunk) => ({ seq: chunk.seq + offset, data: chunk.data })) };
}

export class SessionMirror {
  private readonly files = new Map<string, FileState>();

  constructor(private readonly deps: MirrorDeps) {}

  async tick(): Promise<TickResult> {
    const listed = this.deps.list().filter((file) => sessionPath(file.path) !== null);
    await this.learn(listed);
    for (const file of listed) this.plan(file);
    const batch = this.collect(listed.filter((file) => this.files.has(file.path)).sort((a, b) => b.mtimeMs - a.mtimeMs));
    if (batch.length === 0) return { files: 0, chunks: 0, bytes: 0, refused: 0 };
    const outcomes = await this.deps.save(batch.map((pending) => pending.sent));
    return this.apply(batch, outcomes);
  }

  settled(path: string): { file: KnownFile; offset: number } | null {
    const state = this.files.get(path);
    if (state === undefined || !allSaved(state)) return null;
    const start = state.offset * CHUNK;
    const chunks = state.hashes.flatMap((hash, seq): [number, string][] => [[seq + state.offset, hash]]);
    const compactAt = state.compactAt === null ? null : state.compactAt + start;
    return { offset: state.offset, file: { path, size: state.size + start, compactAt, deleted: false, kind: state.kind, chat: state.chat, chunks } };
  }

  private async learn(listed: ListedFile[]): Promise<void> {
    for (const file of listed) {
      const state = this.files.get(file.path);
      if (state !== undefined && state.mark !== this.deps.offsets.mark(file.path)) this.files.delete(file.path);
    }
    const unknown = listed.filter((file) => !this.files.has(file.path)).slice(0, PATHS_PER_ASK);
    if (unknown.length === 0) return;
    const known = new Map((await this.deps.known(unknown.map((file) => file.path))).map((file) => [file.path, file]));
    for (const file of unknown) this.files.set(file.path, this.stateFor(file, known.get(file.path)));
  }

  private stateFor(file: ListedFile, known: KnownFile | undefined): FileState {
    const offset = this.deps.offsets.decide(file.path, file.size, (start, length) => this.deps.read(file.path, start, length));
    const mark = this.deps.offsets.mark(file.path);
    if (offset === null) return { ...stateOf(), held: true, mark };
    return { ...stateOf(known === undefined ? undefined : shifted(known, offset)), offset, mark };
  }

  private plan(file: ListedFile): void {
    const state = this.files.get(file.path);
    if (state === undefined || resting(state, file)) return;
    const before = lastSeen(state);
    Object.assign(state, { seenSize: file.size, seenMtime: file.mtimeMs, refused: false });
    const count = chunkCount(file.size);
    for (const seq of state.todo) if (seq >= count) state.todo.delete(seq);
    if (state.compactAt !== null && state.compactAt >= file.size) state.compactAt = null;
    replan(state, before >= 0 ? before : state.size, before >= 0, file.size);
  }

  private collect(listed: ListedFile[]): Pending[] {
    const batch: Pending[] = [];
    const budget = { bytes: REQUEST_BYTES, reads: READS_PER_TICK };
    for (const file of listed) {
      if (batch.length >= FILES_PER_REQUEST || budget.bytes <= 0 || budget.reads <= 0) break;
      const pending = this.pendingOf(file, budget);
      if (pending !== null) batch.push(pending);
    }
    return batch;
  }

  private pendingOf(file: ListedFile, budget: { bytes: number; reads: number }): Pending | null {
    const state = this.files.get(file.path);
    if (state === undefined || state.deleted || state.refused || state.held) return null;
    const hashes = new Map<number, string>();
    const sent: SentFile = { path: file.path, size: file.size, chunks: [] };
    const read = this.readTodo(file, state, budget, sent, hashes);
    if (read === 'shrank') return null;
    const at = sessionPath(file.path);
    if (at?.kind === 'top') this.describe(at.session, state, sent);
    return this.worthSending(state, sent) ? { file, sent: inMetro(sent, state.offset), hashes } : null;
  }

  private worthSending(state: FileState, sent: SentFile): boolean {
    if (sent.chunks.length > 0) return true;
    if (state.todo.size === 0 && state.size !== sent.size) return true;
    return this.metaMoved(state, sent);
  }

  private readTodo(file: ListedFile, state: FileState, budget: { bytes: number; reads: number }, sent: SentFile, hashes: Map<number, string>): 'ok' | 'shrank' {
    const seqs = [...state.todo].sort((a, b) => a - b).slice(0, CHUNKS_PER_FILE);
    if (seqs.length === 0) return 'ok';
    const first = seqs[0] ?? 0;
    const last = seqs.filter((seq) => seq - first < CHUNKS_PER_FILE).at(-1) ?? first;
    const start = first * CHUNK;
    const end = Math.min((last + 1) * CHUNK, file.size);
    budget.reads -= 1;
    const bytes = this.deps.read(file.path, start, end - start);
    if (bytes.length < end - start) {
      state.seenSize = -1;
      return 'shrank';
    }
    if (!this.verified(state, first, bytes)) return this.readTodo(file, state, budget, sent, hashes);
    this.examine({ file, state, budget, sent, hashes }, range(first, last + 1), bytes, start);
    return 'ok';
  }

  private verified(state: FileState, first: number, bytes: Buffer): boolean {
    const check = state.verify;
    if (check === null || check.seq !== first) return true;
    state.verify = null;
    if (sha(bytes.subarray(0, check.length)) === check.hash) return true;
    compareAll(state, chunkCount(state.seenSize));
    return false;
  }

  private examine(c: { file: ListedFile; state: FileState; budget: { bytes: number }; sent: SentFile; hashes: Map<number, string> }, seqs: number[], bytes: Buffer, start: number): void {
    for (const seq of seqs) {
      const data = bytes.subarray(seq * CHUNK - start, Math.min((seq + 1) * CHUNK, c.file.size) - start);
      const hash = sha(data);
      c.state.local.set(seq, { length: data.length, hash });
      this.noteContent(c.state, c.sent, seq, data);
      if (c.state.hashes[seq] === hash) {
        c.state.todo.delete(seq);
        continue;
      }
      if (c.budget.bytes < data.length) break;
      c.budget.bytes -= data.length;
      c.sent.chunks.push({ seq, data: data.toString('base64') });
      c.hashes.set(seq, hash);
    }
  }

  private noteContent(state: FileState, sent: SentFile, seq: number, data: Buffer): void {
    const compact = compactIn(data, seq * CHUNK, state.offset === 0);
    if (compact !== null && compact > (state.compactAt ?? -1)) state.compactAt = compact;
    if (seq !== 0 || state.offset !== 0 || sessionPath(sent.path)?.kind !== 'top') return;
    const title = this.deps.titleOf(data);
    if (title !== null) sent.title = title;
  }

  private describe(session: string, state: FileState, sent: SentFile): void {
    const { kind, chat } = this.deps.kindOf(session) ?? heldKind(state);
    sent.kind = kind;
    if (chat !== null) sent.chat = chat;
    if (state.compactAt !== null && state.compactAt < sent.size) sent.compactAt = state.compactAt;
  }

  private metaMoved(state: FileState, sent: SentFile): boolean {
    return sent.kind !== undefined && (sent.kind !== state.kind || (sent.chat ?? null) !== state.chat);
  }

  private apply(batch: Pending[], outcomes: SaveOutcome[]): TickResult {
    const byPath = new Map(outcomes.map((outcome) => [outcome.path, outcome]));
    const result: TickResult = { files: 0, chunks: 0, bytes: 0, refused: 0 };
    for (const pending of batch) {
      const state = this.files.get(pending.file.path);
      const outcome = byPath.get(pending.file.path);
      if (state === undefined || outcome === undefined) continue;
      if (outcome.deleted === true) Object.assign(state, { deleted: true, todo: new Set<number>(), verify: null });
      else if (outcome.refused !== undefined) Object.assign(state, { refused: true, todo: new Set<number>(), verify: null });
      else if (typeof outcome.size === 'number') this.saved(state, pending, outcome.size - state.offset * CHUNK);
      result.refused += outcome.refused === undefined ? 0 : 1;
      if (typeof outcome.size !== 'number') continue;
      result.files += 1;
      result.chunks += pending.hashes.size;
      result.bytes += pending.sent.chunks.reduce((sum, chunk) => sum + Math.floor((chunk.data.length * 3) / 4), 0);
    }
    return result;
  }

  private saved(state: FileState, pending: Pending, size: number): void {
    state.size = size;
    state.hashes.length = Math.min(state.hashes.length, chunkCount(size));
    for (const [seq, hash] of pending.hashes) {
      state.hashes[seq] = hash;
      state.todo.delete(seq);
    }
    if (pending.sent.kind !== undefined) {
      state.kind = pending.sent.kind;
      state.chat = pending.sent.chat ?? null;
    }
  }
}

const TOP_KINDS: ReadonlySet<string> = new Set<TopKind>(['main', 'chat', 'other']);

const isTopKind = (kind: string): kind is TopKind => TOP_KINDS.has(kind);

function heldKind(state: FileState): { kind: TopKind; chat: string | null } {
  return isTopKind(state.kind) ? { kind: state.kind, chat: state.chat } : { kind: 'other', chat: null };
}

const NOTHING_KNOWN: KnownFile = { path: '', size: 0, compactAt: null, deleted: false, kind: '', chat: null, chunks: [] };

function stateOf(known: KnownFile = NOTHING_KNOWN): FileState {
  const hashes: string[] = [];
  for (const [seq, hash] of known.chunks) hashes[seq] = hash;
  return {
    size: known.size,
    hashes,
    compactAt: known.compactAt,
    kind: known.kind,
    chat: known.chat,
    deleted: known.deleted,
    refused: false,
    held: false,
    offset: 0,
    mark: '',
    seenSize: -1,
    seenMtime: -1,
    todo: new Set<number>(),
    verify: null,
    local: new Map(),
  };
}

const resting = (state: FileState, file: ListedFile): boolean => state.deleted || state.held || (file.size === state.seenSize && file.mtimeMs === state.seenMtime);

const lastSeen = (state: FileState): number => (state.refused ? -1 : state.seenSize);

const allSaved = (state: FileState): boolean => !state.held && !state.deleted && !state.refused && state.todo.size === 0 && state.seenSize === state.size;

function addRange(state: FileState, from: number, to: number): void {
  for (const seq of range(from, to)) state.todo.add(seq);
}

function replan(state: FileState, known: number, local: boolean, size: number): void {
  const count = chunkCount(size);
  if (size < known) {
    compareAll(state, count);
    return;
  }
  if (known === 0) {
    addRange(state, 0, count);
    return;
  }
  const anchor = anchorOf(state, known, local);
  if (anchor === null && !local) {
    compareAll(state, count);
    return;
  }
  addRange(state, chunkCount(known) - 1, count);
  if (anchor !== null) state.verify = anchor;
  if (!local) addHoles(state, chunkCount(known) - 1);
}

function addHoles(state: FileState, below: number): void {
  for (let seq = 0; seq < below; seq += 1) if (state.hashes[seq] === undefined) state.todo.add(seq);
}

function compareAll(state: FileState, count: number): void {
  addRange(state, 0, count);
  state.verify = null;
}

function anchorOf(state: FileState, known: number, local: boolean): Anchor | null {
  const seq = chunkCount(known) - 1;
  const length = known - seq * CHUNK;
  const hash = local ? state.local.get(seq) : { length, hash: state.hashes[seq] };
  return hash?.hash !== undefined && hash.length === length ? { seq, length, hash: hash.hash } : null;
}
