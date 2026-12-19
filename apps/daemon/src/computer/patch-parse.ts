export interface Chunk {
  context: string | null;
  oldLines: string[];
  newLines: string[];
  eof: boolean;
}

export type PatchOp =
  | { kind: 'add'; path: string; content: string }
  | { kind: 'delete'; path: string }
  | { kind: 'update'; path: string; moveTo: string | null; chunks: Chunk[] };

const BEGIN = '*** Begin Patch';
const END = '*** End Patch';
const ADD = '*** Add File: ';
const DELETE = '*** Delete File: ';
const UPDATE = '*** Update File: ';
const MOVE = '*** Move to: ';
const EOF_MARK = '*** End of File';
const HEADERS = 'the hunk headers are "*** Add File: <path>", "*** Delete File: <path>" and "*** Update File: <path>"';

class Lines {
  at = 0;
  constructor(readonly all: string[]) {}

  get done(): boolean {
    return this.at >= this.all.length;
  }

  get peek(): string {
    return this.all[this.at] ?? '';
  }

  take(): string {
    const line = this.peek;
    this.at += 1;
    return line;
  }

  get atHeader(): boolean {
    const line = this.peek.trim();
    return line.startsWith(ADD) || line.startsWith(DELETE) || line.startsWith(UPDATE);
  }
}

const named = (line: string, prefix: string): string => line.trim().slice(prefix.length).trim();

function addOp(lines: Lines, path: string): PatchOp {
  let content = '';
  while (!lines.done && lines.peek.startsWith('+')) content += `${lines.take().slice(1)}\n`;
  return { kind: 'add', path, content };
}

function chunkLine(chunk: Chunk, line: string): boolean {
  const mark = line.slice(0, 1);
  const rest = line.slice(1);
  if (line === '' || mark === ' ') {
    chunk.oldLines.push(rest);
    chunk.newLines.push(rest);
  } else if (mark === '-') chunk.oldLines.push(rest);
  else if (mark === '+') chunk.newLines.push(rest);
  else return false;
  return true;
}

const isHunkHead = (line: string): boolean => {
  const head = line.trim();
  return head === '@@' || head.startsWith('@@ ');
};

function openChunk(lines: Lines, path: string, first: boolean): Chunk | string {
  const head = lines.peek.trim();
  const opened = isHunkHead(head);
  if (!opened && !first) return `unexpected line in the update of ${path}: "${lines.peek}"`;
  if (opened) lines.take();
  return { context: opened && head !== '@@' ? head.slice(3) : null, oldLines: [], newLines: [], eof: false };
}

function fillChunk(lines: Lines, path: string, chunk: Chunk): Chunk | string {
  let count = 0;
  while (!lines.done && !lines.atHeader) {
    const line = lines.peek;
    if (line.trim() === EOF_MARK) {
      lines.take();
      chunk.eof = true;
      break;
    }
    if (count > 0 && isHunkHead(line)) break;
    if (!chunkLine(chunk, line)) return count === 0 ? `unexpected line in the update of ${path}: "${line}"` : chunk;
    lines.take();
    count += 1;
  }
  return count === 0 ? `a hunk of the update of ${path} has no lines` : chunk;
}

function readChunk(lines: Lines, path: string, first: boolean): Chunk | string {
  const chunk = openChunk(lines, path, first);
  return typeof chunk === 'string' ? chunk : fillChunk(lines, path, chunk);
}

function updateOp(lines: Lines, path: string): PatchOp | string {
  const moveTo = lines.peek.trim().startsWith(MOVE) ? named(lines.take(), MOVE) : null;
  const chunks: Chunk[] = [];
  while (!lines.done && !lines.atHeader) {
    const chunk = readChunk(lines, path, chunks.length === 0);
    if (typeof chunk === 'string') return chunk;
    chunks.push(chunk);
  }
  return chunks.length === 0 ? `the update of ${path} is empty` : { kind: 'update', path, moveTo, chunks };
}

function nextOp(lines: Lines): PatchOp | string {
  const line = lines.take();
  const head = line.trim();
  if (head.startsWith(ADD)) return addOp(lines, named(line, ADD));
  if (head.startsWith(DELETE)) return { kind: 'delete', path: named(line, DELETE) };
  if (head.startsWith(UPDATE)) return updateOp(lines, named(line, UPDATE));
  return `"${line}" is not a hunk header: ${HEADERS}`;
}

function bodyOf(text: string): string[] | string {
  const all = text.trim().split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (all[0]?.trim() !== BEGIN) return `the first line of the patch must be "${BEGIN}"`;
  if (all.length < 2 || all.at(-1)?.trim() !== END) return `the last line of the patch must be "${END}"`;
  return all.slice(1, -1);
}

const pathless = (op: PatchOp): boolean => op.path === '' || (op.kind === 'update' && op.moveTo === '');

export function parsePatch(text: string): PatchOp[] | string {
  const body = bodyOf(text);
  if (typeof body === 'string') return body;
  const lines = new Lines(body);
  const ops: PatchOp[] = [];
  while (!lines.done) {
    const op = nextOp(lines);
    if (typeof op === 'string') return op;
    if (pathless(op)) return 'a hunk names no path';
    ops.push(op);
  }
  return ops.length === 0 ? 'the patch changes nothing' : ops;
}
