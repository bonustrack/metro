import { SESSION_CHUNK_BYTES as CHUNK, chunkCount } from '@metro-labs/core/session-paths';
import { completedCall, entryOf, noteToolLine, parseLines, timestampOf, type ToolCall, type TranscriptEntry } from '@metro-labs/core/transcript';

export const TRANSCRIPT_PAGE = 50;
const WINDOW_CHUNKS = 64;
const SCAN_CHUNKS = 256;
const WORKER_CHUNKS = 8;
const NEWLINE = 0x0a;

export type ChunkAt = (from: number, to: number) => Promise<Buffer[]>;

export interface TranscriptSlice {
  entries: TranscriptEntry[];
  before: number | null;
}

interface Line {
  start: number;
  text: string;
}

function linesIn(bytes: Buffer, start: number, whole: boolean): { lines: Line[]; first: number } {
  const cut = whole ? 0 : bytes.indexOf(NEWLINE) + 1;
  if (!whole && cut === 0) return { lines: [], first: start + bytes.length };
  const lines: Line[] = [];
  let at = cut;
  while (at < bytes.length) {
    const end = bytes.indexOf(NEWLINE, at);
    const stop = end < 0 ? bytes.length : end;
    if (stop > at) lines.push({ start: start + at, text: bytes.subarray(at, stop).toString('utf8') });
    at = stop + 1;
  }
  return { lines, first: start + cut };
}

export interface PlacedEntry {
  start: number;
  entry: TranscriptEntry;
}

export interface EntriesBefore {
  found: PlacedEntry[];
  from: number;
}

function entriesOf(lines: Line[]): PlacedEntry[] {
  return lines.flatMap((line) => {
    const parsed = parseLines(line.text)[0];
    const entry = parsed === undefined ? null : entryOf(parsed);
    return entry === null ? [] : [{ start: line.start, entry }];
  });
}

export async function entriesBefore(chunkAt: ChunkAt, size: number, before: number): Promise<EntriesBefore> {
  const end = Math.min(before, size);
  if (end <= 0) return { found: [], from: 0 };
  const last = chunkCount(end) - 1;
  const parts: Buffer[] = [];
  for (let first = last; ; first -= 1) {
    parts.unshift(...(await chunkAt(first, first)));
    const bytes = Buffer.concat(parts).subarray(0, end - first * CHUNK);
    const { lines, first: from } = linesIn(bytes, first * CHUNK, first === 0);
    const found = entriesOf(lines);
    if (found.length >= TRANSCRIPT_PAGE || first === 0 || last - first + 1 >= WINDOW_CHUNKS) return { found, from: from < end ? from : first * CHUNK };
  }
}

export async function transcriptBefore(chunkAt: ChunkAt, size: number, before: number): Promise<TranscriptSlice> {
  const { found, from } = await entriesBefore(chunkAt, size, before);
  return sliceOf(found, from);
}

function sliceOf(found: PlacedEntry[], from: number): TranscriptSlice {
  const kept = found.slice(-TRANSCRIPT_PAGE);
  const cursor = found.length > TRANSCRIPT_PAGE ? (kept[0]?.start ?? from) : from;
  return { entries: kept.map((k) => k.entry), before: cursor > 0 ? cursor : null };
}

function linesHolding(bytes: Buffer, toolUse: string): Record<string, unknown>[] {
  return bytes
    .toString('utf8')
    .split('\n')
    .filter((line) => line.includes(toolUse))
    .flatMap((line) => parseLines(line));
}

export async function toolCallIn(files: { chunkAt: ChunkAt; size: number }[], toolUse: string): Promise<ToolCall | null> {
  for (const file of files) {
    const found: Partial<ToolCall> = {};
    let carry = Buffer.alloc(0);
    const last = chunkCount(file.size) - 1;
    for (let seq = last; seq >= 0 && last - seq < SCAN_CHUNKS; seq -= 1) {
      const bytes = Buffer.concat([...(await file.chunkAt(seq, seq)), carry]);
      const cut = seq === 0 ? 0 : bytes.indexOf(NEWLINE) + 1;
      carry = bytes.subarray(0, cut);
      for (const line of linesHolding(bytes.subarray(cut), toolUse)) noteToolLine(found, line, toolUse);
      if (found.name !== undefined && found.result !== undefined) break;
    }
    if (found.name !== undefined) return completedCall(found.name, found);
  }
  return null;
}

export async function tailLines(chunkAt: ChunkAt, size: number): Promise<Record<string, unknown>[]> {
  if (size <= 0) return [];
  const last = chunkCount(size) - 1;
  const first = Math.max(0, last - WORKER_CHUNKS + 1);
  const text = Buffer.concat(await chunkAt(first, last)).toString('utf8');
  return parseLines(first === 0 ? text : text.slice(text.indexOf('\n') + 1));
}

export function firstTimeIn(bytes: Buffer): number | null {
  for (const line of parseLines(bytes.toString('utf8'))) {
    const at = timestampOf(line);
    if (at !== null) return at;
  }
  return null;
}

export function lastTimeIn(bytes: Buffer): number | null {
  const lines = parseLines(bytes.toString('utf8'));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    const at = line === undefined ? null : timestampOf(line);
    if (at !== null) return at;
  }
  return null;
}
