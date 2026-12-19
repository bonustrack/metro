import { join, resolve } from 'node:path';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { errMsg } from '@metro-labs/core/log';
import { errResult, ok } from '../mcp/ctx.js';
import type { ComputerHost } from './host.js';
import { mediaAnswer, mediaKindOf, type ComputerResult, type MediaKind } from './media.js';
import { Capture, type Ran } from './run.js';

export const READ_LINES = 2000;
export const READ_BYTES = 100_000;
export const LINE_MAX = 2000;
export const FILE_MAX = 10 * 1024 * 1024;
const SNIFF = 8192;
const ERR_MAX = 4096;

const CHECKS = [
  '[ ! -d "$1" ] || exit 4',
  '[ -e "$1" ] || exit 3',
  '[ -f "$1" ] || exit 5',
  '[ -r "$1" ] || exit 6',
];

const READ = [...CHECKS, 'tail -n "+$2" -- "$1" | head -n "$3" | head -c "$4"'].join('\n');

const WHOLE = [...CHECKS, 'head -c "$2" -- "$1"'].join('\n');

const WRITE = [
  'set -e',
  'p=$1',
  'n=0',
  'while [ -L "$p" ]; do',
  '  n=$((n + 1))',
  '  [ "$n" -le 40 ] || exit 8',
  '  l=$(readlink -- "$p")',
  '  case $l in /*) p=$l ;; *) p=$(dirname -- "$p")/$l ;; esac',
  'done',
  '[ ! -d "$p" ] || exit 4',
  '[ ! -e "$p" ] || [ -f "$p" ] || exit 5',
  '[ ! -e "$p" ] || [ -w "$p" ] || exit 7',
  'd=$(dirname -- "$p")',
  'mkdir -p -- "$d"',
  '[ -w "$d" ] || exit 9',
  'tmp=$p.metro-$$',
  'trap \'rm -f -- "$tmp"\' EXIT',
  'if [ -f "$p" ]; then cp -p -- "$p" "$tmp"; fi',
  'cat > "$tmp"',
  'mv -f -- "$tmp" "$p"',
  'trap - EXIT',
  'printf "%s" "$p"',
].join('\n');

const REMOVE = ['[ -e "$1" ] || [ -L "$1" ] || exit 0', '[ ! -d "$1" ] || [ -L "$1" ] || exit 4', 'rm -f -- "$1"'].join('\n');

const REFUSALS: Record<number, (path: string) => string> = {
  3: (path) => `no such file: ${path}`,
  4: (path) => `${path} is a folder; look into it with bash (ls)`,
  5: (path) => `${path} is not a regular file`,
  6: (path) => `the agent may not read ${path}`,
  7: (path) => `the agent may not write ${path}`,
  8: (path) => `${path} goes through too many links`,
  9: (path) => `the agent may not write in the folder of ${path}`,
  10: (path) => `${path} is not a folder`,
};

export function pathIn(home: string, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '' || raw.includes('\0')) return null;
  const named = raw === '~' ? home : raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;
  return resolve(home, named);
}

export function failure(tool: string, path: string, ran: Ran, err: Capture): string {
  if (ran.timedOut) return `${tool}: ${path} took too long as the agent, so it was stopped`;
  const refusal = ran.status === null ? undefined : REFUSALS[ran.status];
  if (refusal !== undefined) return `${tool}: ${refusal(path)}`;
  const said = err.text().trim().split('\n').at(-1) ?? '';
  const why = said === '' ? (ran.status === null ? `ended by signal ${ran.signal ?? 'unknown'}` : `exit code ${String(ran.status)}`) : said;
  return `${tool}: could not use ${path} as the agent: ${why}`;
}

export interface Failed {
  failed: string;
}

interface Ok {
  out: Capture;
  ran: Ran;
}

async function asAgent(host: ComputerHost, tool: string, path: string, run: { script: string; args: string[]; outMax: number; input?: string }): Promise<Ok | Failed> {
  const out = new Capture(run.outMax);
  const err = new Capture(ERR_MAX);
  let ran: Ran;
  try {
    ran = await host.script(run.script, run.args, out, err, run.input);
  } catch (e) {
    return { failed: `${tool}: could not run as the agent: ${errMsg(e)}` };
  }
  return ran.status !== 0 || ran.timedOut ? { failed: failure(tool, path, ran, err) } : { out, ran };
}

export function wholeNumber(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined || raw === null) return fallback;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= max ? raw : null;
}

const binary = (bytes: Buffer): boolean => bytes.subarray(0, SNIFF).includes(0);

const numbered = (lines: readonly string[], first: number): string =>
  lines.map((line, i) => `${String(first + i).padStart(6)}\t${line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)} [line cut]` : line}`).join('\n');

function linesOf(bytes: Buffer, limit: number): { lines: string[]; more: boolean } {
  const cut = bytes.length > READ_BYTES;
  const lines = bytes.subarray(0, READ_BYTES).toString('utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (cut && lines.length > 1) lines.pop();
  return { lines: lines.slice(0, limit), more: cut || lines.length > limit };
}

function readAnswer(path: string, bytes: Buffer, offset: number, limit: number): ToolResult {
  if (binary(bytes)) return errResult(`read_file: ${path} looks like a binary file; read_file shows text only`);
  const { lines, more } = linesOf(bytes, limit);
  if (lines.length === 0) return ok(offset === 1 ? `(${path} is empty)` : `(${path} has fewer than ${String(offset)} lines)`);
  const shown = numbered(lines, offset);
  return ok(more ? `${shown}\n[more lines follow: call read_file with offset ${String(offset + lines.length)} to read on]` : shown);
}

async function readMedia(host: ComputerHost, path: string, kind: MediaKind): Promise<ComputerResult> {
  const done = await asAgent(host, 'read_file', path, { script: WHOLE, args: [path, String(kind.max + 1)], outMax: kind.max + 1 });
  if ('failed' in done) return errResult(done.failed);
  const bytes = done.out.bytes();
  if (bytes.length > kind.max) return errResult(`read_file: ${path} is over the ${String(kind.max)} bytes read_file returns for a ${kind.label}; look at it with bash`);
  if (!kind.holds(bytes)) return errResult(`read_file: ${path} does not hold a ${kind.label}`);
  return mediaAnswer(path, kind, bytes);
}

export async function readFileTool(host: ComputerHost, args: Record<string, unknown>): Promise<ComputerResult> {
  const path = pathIn(host.home, args.path);
  if (path === null) return errResult('read_file: path must name a file, as text');
  const kind = mediaKindOf(path);
  if (kind !== undefined) return readMedia(host, path, kind);
  const offset = wholeNumber(args.offset, 1, Number.MAX_SAFE_INTEGER);
  const limit = wholeNumber(args.limit, READ_LINES, READ_LINES);
  if (offset === null || limit === null) return errResult(`read_file: offset must be a line number from 1, and limit a number of lines from 1 to ${String(READ_LINES)}`);
  const done = await asAgent(host, 'read_file', path, { script: READ, args: [path, String(offset), String(limit + 1), String(READ_BYTES + 1)], outMax: READ_BYTES + 1 });
  return 'failed' in done ? errResult(done.failed) : readAnswer(path, done.out.bytes(), offset, limit);
}

export async function writeAs(host: ComputerHost, tool: string, path: string, content: string): Promise<string | Failed> {
  const done = await asAgent(host, tool, path, { script: WRITE, args: [path], outMax: ERR_MAX, input: content });
  if ('failed' in done) return done;
  if (done.ran.inputError !== undefined) return { failed: `${tool}: ${path} was not written whole: ${done.ran.inputError}` };
  const written = done.out.text();
  return written === '' ? path : written;
}

export async function writeFileTool(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  const path = pathIn(host.home, args.path);
  if (path === null) return errResult('write_file: path must name a file, as text');
  if (typeof args.content !== 'string') return errResult('write_file: content must be text');
  const bytes = Buffer.byteLength(args.content, 'utf8');
  if (bytes > FILE_MAX) return errResult(`write_file: content is ${String(bytes)} bytes, over the ${String(FILE_MAX)} a call writes; use bash for larger files`);
  const written = await writeAs(host, 'write_file', path, args.content);
  if (typeof written !== 'string') return errResult(written.failed);
  return ok(`Wrote ${String(bytes)} bytes to ${written}`);
}

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

function edited(text: string, oldText: string, newText: string, all: boolean): string {
  if (all) return text.split(oldText).join(newText);
  const at = text.indexOf(oldText);
  return text.slice(0, at) + newText + text.slice(at + oldText.length);
}

interface EditArgs {
  path: string;
  oldText: string;
  newText: string;
  all: boolean;
}

function editArgs(home: string, args: Record<string, unknown>): EditArgs | string {
  const path = pathIn(home, args.path);
  if (path === null) return 'edit_file: path must name a file, as text';
  if (typeof args.old_string !== 'string' || args.old_string === '') return 'edit_file: old_string must be the exact text to replace, not empty';
  if (typeof args.new_string !== 'string') return 'edit_file: new_string must be text';
  if (args.old_string === args.new_string) return 'edit_file: old_string and new_string are the same, so there is nothing to change';
  if (args.replace_all !== undefined && typeof args.replace_all !== 'boolean') return 'edit_file: replace_all must be true or false';
  return { path, oldText: args.old_string, newText: args.new_string, all: args.replace_all === true };
}

export async function currentText(host: ComputerHost, tool: string, path: string): Promise<string | Failed> {
  const done = await asAgent(host, tool, path, { script: WHOLE, args: [path, String(FILE_MAX + 1)], outMax: FILE_MAX + 1 });
  if ('failed' in done) return done;
  const bytes = done.out.bytes();
  if (bytes.length > FILE_MAX) return { failed: `${tool}: ${path} is over ${String(FILE_MAX)} bytes; edit it with bash` };
  if (binary(bytes)) return { failed: `${tool}: ${path} looks like a binary file; ${tool} changes text only` };
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : { failed: `${tool}: ${path} is not UTF-8 text, so ${tool} leaves it alone; use bash` };
}

export async function removeAs(host: ComputerHost, tool: string, path: string): Promise<Failed | null> {
  const done = await asAgent(host, tool, path, { script: REMOVE, args: [path], outMax: ERR_MAX });
  return 'failed' in done ? done : null;
}

export async function editFileTool(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  const edit = editArgs(host.home, args);
  if (typeof edit === 'string') return errResult(edit);
  const text = await currentText(host, 'edit_file', edit.path);
  if (typeof text !== 'string') return errResult(text.failed);
  const found = occurrences(text, edit.oldText);
  if (found === 0) return errResult(`edit_file: old_string was not found in ${edit.path}; nothing changed. Read the file again and copy the text exactly`);
  if (found > 1 && !edit.all) return errResult(`edit_file: old_string is in ${edit.path} ${String(found)} times; nothing changed. Add surrounding lines to make it unique, or set replace_all`);
  const next = edited(text, edit.oldText, edit.newText, edit.all);
  if (Buffer.byteLength(next, 'utf8') > FILE_MAX) return errResult(`edit_file: the edited file would be over ${String(FILE_MAX)} bytes; nothing changed`);
  const written = await writeAs(host, 'edit_file', edit.path, next);
  if (typeof written !== 'string') return errResult(written.failed);
  const count = edit.all ? found : 1;
  return ok(`Edited ${written}: ${String(count)} ${count === 1 ? 'replacement' : 'replacements'}`);
}
