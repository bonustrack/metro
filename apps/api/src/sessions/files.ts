import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { openBytes, openSecret, sealBytes, sealSecret } from '@metro-labs/connectors/secrets';
import type { SessionKind } from '../db/schema.js';

export const CHUNK_BYTES = 256 * 1024;
export const READ_CHUNKS_MAX = 16;
export const FILES_PER_SAVE_MAX = 64;
export const PATHS_PER_ASK_MAX = 256;
export const FILE_BYTES_MAX = 1024 * 1024 * 1024;
export const AGENT_BYTES_MAX = 16 * 1024 * 1024 * 1024;
export const AGENT_FILES_MAX = 50_000;
export const LEDGER_BYTES_MAX = 512 * 1024;
const TITLE_MAX = 200;
const ID = '[A-Za-z0-9-]{8,64}';
const TOP_RE = new RegExp(`^(${ID})\\.jsonl$`);
const WORKER_RE = new RegExp(`^(${ID})/subagents/agent-[A-Za-z0-9_-]{1,64}\\.jsonl$`);
const FILE_RE = new RegExp(`^(${ID})/(?:subagents/agent-[A-Za-z0-9_-]{1,64}\\.meta\\.json|tool-results/[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})$`);
const SESSION_RE = new RegExp(`^${ID}$`);
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const CONTROL_RE = /[\p{Cc}\u2028\u2029\u200B\u202A-\u202E\u2066-\u2069\uFEFF]+/gu;
const TOP_KINDS: ReadonlySet<string> = new Set(['main', 'chat', 'other']);
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export type TopKind = Extract<SessionKind, 'main' | 'chat' | 'other'>;

export interface SessionPath {
  path: string;
  session: string;
  kind: 'top' | 'worker' | 'file';
}

export interface SentChunk {
  seq: number;
  data: Buffer;
}

export interface FileSave {
  at: SessionPath;
  kind: TopKind | null;
  chat: string | null;
  size: number;
  compactAt: number | null;
  title: string | null | undefined;
  chunks: SentChunk[];
}

export const notSetUp = (): ApiError => new ApiError('Sessions are not set up on this server: METRO_CONNECTORS_KEY is unset.', 503);

export function sessionPath(value: unknown): SessionPath | null {
  if (typeof value !== 'string') return null;
  const top = TOP_RE.exec(value);
  if (top?.[1] !== undefined) return { path: value, session: top[1], kind: 'top' };
  const worker = WORKER_RE.exec(value);
  if (worker?.[1] !== undefined) return { path: value, session: worker[1], kind: 'worker' };
  const file = FILE_RE.exec(value);
  return file?.[1] === undefined ? null : { path: value, session: file[1], kind: 'file' };
}

export const sessionIdOf = (value: unknown): string | null => (typeof value === 'string' && SESSION_RE.test(value) ? value : null);

export const chunkCount = (size: number): number => Math.ceil(size / CHUNK_BYTES);

const expectedBytes = (size: number, seq: number): number => Math.min(CHUNK_BYTES, size - seq * CHUNK_BYTES);

export const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

function bytesOf(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length > Math.ceil(CHUNK_BYTES / 3) * 4 || !BASE64_RE.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.toString('base64') === value ? bytes : null;
}

const isCount = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

function chunkOf(raw: unknown, size: number): SentChunk {
  const seq = isRecord(raw) ? raw.seq : undefined;
  if (!isCount(seq, chunkCount(size) - 1)) throw new ApiError('a chunk lies past the end of its file', 400);
  const data = bytesOf(isRecord(raw) ? raw.data : undefined);
  if (data?.length !== expectedBytes(size, seq)) throw new ApiError(`chunk ${String(seq)} must be ${String(expectedBytes(size, seq))} bytes of base64`, 400);
  return { seq, data };
}

function chunksOf(raw: unknown, size: number): SentChunk[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > READ_CHUNKS_MAX) throw new ApiError(`chunks must be a list of at most ${String(READ_CHUNKS_MAX)}`, 400);
  const chunks = raw.map((chunk) => chunkOf(chunk, size));
  if (new Set(chunks.map((chunk) => chunk.seq)).size !== chunks.length) throw new ApiError('a chunk is sent twice', 400);
  return chunks;
}

export function titleOf(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string') throw new ApiError('title must be text', 400);
  const clean = value.replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim();
  return clean === '' ? null : Array.from(GRAPHEMES.segment(clean.slice(0, TITLE_MAX * 16)), (part) => part.segment).slice(0, TITLE_MAX).join('');
}

function topKindOf(value: unknown, at: SessionPath): TopKind | null {
  if (at.kind !== 'top' || value === undefined) return null;
  if (typeof value !== 'string' || !TOP_KINDS.has(value)) throw new ApiError('kind must be main, chat or other', 400);
  return value as TopKind;
}

function chatFieldOf(value: unknown, kind: TopKind | null): string | null {
  if (kind !== 'chat') return null;
  const chat = parseId(value);
  if (chat === null) throw new ApiError('a chat session names its chat', 400);
  return chat;
}

export function fileSaveOf(raw: unknown): FileSave {
  const input = isRecord(raw) ? raw : {};
  const at = sessionPath(input.path);
  if (at === null) throw new ApiError('path is not a session file', 400);
  if (!isCount(input.size, FILE_BYTES_MAX)) throw new ApiError('size must be a whole number of bytes, 1 GiB at most', 400);
  const kind = topKindOf(input.kind, at);
  const compactAt = isCount(input.compactAt, input.size - 1) && at.kind === 'top' ? input.compactAt : null;
  return { at, kind, chat: chatFieldOf(input.chat, kind), size: input.size, compactAt, title: at.kind === 'top' ? titleOf(input.title) : undefined, chunks: chunksOf(input.chunks, input.size) };
}

export function readRangeOf(body: unknown): { path: string; from: number; count: number } {
  const input = isRecord(body) ? body : {};
  const at = sessionPath(input.path);
  const from = input.from ?? 0;
  const count = input.count ?? READ_CHUNKS_MAX;
  if (at === null) throw new ApiError('path is not a session file', 400);
  if (!isCount(from, Number.MAX_SAFE_INTEGER)) throw new ApiError('from must be a chunk number', 400);
  if (!isCount(count, READ_CHUNKS_MAX) || count === 0) throw new ApiError(`count must be 1 to ${String(READ_CHUNKS_MAX)}`, 400);
  return { path: at.path, from, count };
}

export function pathsOf(raw: unknown): SessionPath[] {
  if (!Array.isArray(raw) || raw.length > PATHS_PER_ASK_MAX) throw new ApiError(`paths must be a list of at most ${String(PATHS_PER_ASK_MAX)}`, 400);
  return raw.map((value) => {
    const at = sessionPath(value);
    if (at === null) throw new ApiError('a path is not a session file', 400);
    return at;
  });
}

const chunkId = (row: string, seq: number): string => `${row}/${String(seq)}`;

export const sealChunk = (key: Buffer, agent: string, row: string, seq: number, plain: Buffer): string => sealBytes(key, agent, chunkId(row, seq), gzipSync(plain), 'session');

export const openChunk = (key: Buffer, agent: string, row: string, seq: number, body: string): Buffer =>
  gunzipSync(openBytes(key, agent, chunkId(row, seq), body, 'session'), { maxOutputLength: CHUNK_BYTES });

export const sealTitle = (key: Buffer, agent: string, row: string, title: string): string => sealSecret(key, agent, `${row}/title`, title, 'session');

export const sealLedger = (key: Buffer, agent: string, ledger: Record<string, unknown>): string => sealSecret(key, agent, 'ledger', ledger, 'session');

export function openLedger(key: Buffer, agent: string, sealed: string): Record<string, unknown> {
  const ledger = openSecret(key, agent, 'ledger', sealed, 'session');
  if (!isRecord(ledger)) throw new ApiError('the kept ledger could not be read', 500);
  return ledger;
}

export function ledgerOfBody(body: unknown): Record<string, unknown> {
  const ledger = isRecord(body) ? body.ledger : undefined;
  if (!isRecord(ledger) || Array.isArray(ledger)) throw new ApiError('ledger must be an object', 400);
  if (Buffer.byteLength(JSON.stringify(ledger), 'utf8') > LEDGER_BYTES_MAX) throw new ApiError('the ledger is over 512 KiB', 413);
  return ledger;
}
