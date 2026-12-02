import { spawnSync } from 'node:child_process';
import { pickRuntime, runtimeCandidates } from './agent-runtime.js';
import { agentUser, agentUserExpected, asUser, type AgentUser } from './user.js';

export type EntryKind = 'file' | 'dir' | 'link' | 'other' | 'odd';

export interface TreeEntry {
  path: string;
  kind: EntryKind;
  size: number;
}

export class TreeTooLarge extends Error {}

export class TreeRefused extends Error {}

const MIB = 1024 * 1024;
const WALK_ANSWER_MAX = 32 * MIB;
const READ_TOTAL_MAX = 64 * MIB;
const BATCH_PATHS = 200;
const BATCH_BYTES = 16 * MIB;
const HEADER_BYTES = 24;
const PATH_MAX = 4096;
const MISSING = 3;
const TOO_MANY = 4;
const RUN_TIMEOUT_MS = 120_000;
const BAD_SEGMENT = /[\u0000-\u001f\u007f\\]/;

const WALK = [
  'const fs = require("fs");',
  'const path = require("path");',
  'const [root, maxText] = process.argv.slice(1);',
  'const max = Number(maxText);',
  'try { fs.lstatSync(root); } catch { process.exit(3); }',
  'const out = [];',
  'const odd = (dir, name) => {',
  '  if (name.includes("\\ufffd") || /[\\u0000-\\u001f\\u007f\\\\]/.test(name)) return true;',
  '  try { fs.lstatSync(path.join(dir, name)); return false; } catch { return true; }',
  '};',
  'const walk = (dir, prefix) => {',
  '  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {',
  '    if (out.length > max) process.exit(4);',
  '    const rel = prefix + e.name;',
  '    const full = path.join(dir, e.name);',
  '    if (odd(dir, e.name)) out.push(["u", 0, ""]);',
  '    else if (e.isSymbolicLink()) out.push(["l", 0, rel]);',
  '    else if (e.isDirectory()) {',
  '      let open = true;',
  '      try { fs.readdirSync(full); } catch { open = false; }',
  '      out.push([open ? "d" : "o", 0, rel]);',
  '      if (open) walk(full, rel + "/");',
  '    } else if (e.isFile()) out.push(["f", fs.lstatSync(full).size, rel]);',
  '    else out.push(["o", 0, rel]);',
  '  }',
  '};',
  'walk(fs.realpathSync(root), "");',
  'process.stdout.write(out.map((e) => e.join("\\t")).join("\\0"));',
].join('\n');

const READ = [
  'const fs = require("fs");',
  'const path = require("path");',
  'const [root, ...rels] = process.argv.slice(1);',
  'const base = fs.realpathSync(root);',
  'const inside = (p) => p === base || p.startsWith(base + path.sep);',
  'const parts = [];',
  'for (const rel of rels) {',
  '  let bytes = null;',
  '  try {',
  '    const dir = fs.realpathSync(path.dirname(path.join(base, rel)));',
  '    if (inside(dir)) {',
  '      const fd = fs.openSync(path.join(dir, path.basename(rel)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);',
  '      try { if (fs.fstatSync(fd).isFile()) bytes = fs.readFileSync(fd); } finally { fs.closeSync(fd); }',
  '    }',
  '  } catch { bytes = null; }',
  '  parts.push(Buffer.from(bytes === null ? "x\\n" : String(bytes.length) + "\\n"));',
  '  if (bytes !== null) parts.push(bytes);',
  '}',
  'process.stdout.write(Buffer.concat(parts));',
].join('\n');

export interface TreeAccess {
  user: AgentUser | null;
  runtime?: string;
  listingMax?: number;
}

export function treeAccess(): TreeAccess {
  const user = agentUser();
  if (user === null && agentUserExpected()) throw new Error('The agent user is missing, so Metro reads nothing of the agent memory folder.');
  if (user === null) return { user, runtime: process.execPath };
  const runtime = pickRuntime();
  if (runtime === null) throw new TreeRefused(`Metro found no bun or node it can let the agent run safely (owned by root, not writable by others, in folders only root can change) among ${runtimeCandidates().join(', ')}, so the memory stays where it is.`);
  return { user, runtime };
}

export function safeRelative(path: string): boolean {
  if (path === '' || path.length > PATH_MAX || path.startsWith('/')) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..' && !BAD_SEGMENT.test(segment));
}

const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null | undefined)?.code;

interface Ran {
  status: number | null;
  stdout: Buffer;
  stderr: string;
}

function run(access: TreeAccess, script: string, args: readonly string[], answerMax: number): Ran {
  const [file, argv] = asUser(access.user, access.runtime ?? process.execPath, ['-e', script, ...args]);
  const ran = spawnSync(file, argv, { maxBuffer: answerMax, stdio: ['ignore', 'pipe', 'pipe'], cwd: '/', timeout: RUN_TIMEOUT_MS });
  if (codeOf(ran.error) === 'ENOBUFS') throw new TreeTooLarge('The memory folder answered more than Metro reads at once, so it stays where it is.');
  if (ran.error !== undefined) throw ran.error;
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr.toString('utf8').trim().split('\n').at(-1)?.slice(0, 300) ?? '' };
}

const KINDS: Record<string, EntryKind> = { f: 'file', d: 'dir', l: 'link', o: 'other', u: 'odd' };

function entryOf(line: string): TreeEntry {
  const [code = '', sizeText = '', ...rest] = line.split('\t');
  const kind = KINDS[code];
  const path = rest.join('\t');
  const size = Number(sizeText);
  if (kind === undefined || !Number.isSafeInteger(size) || size < 0) throw new TreeRefused('The memory folder listing is not one Metro can trust, so it stays where it is.');
  if (kind === 'odd') return { path: '', kind, size: 0 };
  if (!safeRelative(path)) throw new TreeRefused('The memory folder listing names a path Metro will not use, so it stays where it is.');
  return { path, kind, size };
}

export function walkTree(root: string, max: number, access: TreeAccess = treeAccess()): TreeEntry[] | null {
  const ran = run(access, WALK, [root, String(max)], access.listingMax ?? WALK_ANSWER_MAX);
  if (ran.status === MISSING) return null;
  if (ran.status === TOO_MANY) throw new TreeTooLarge(`The memory folder holds more than ${String(max)} entries, so it stays where it is.`);
  if (ran.status !== 0) throw new Error(`the memory folder could not be listed as the agent: ${ran.stderr || `exit ${String(ran.status)}`}`);
  const text = ran.stdout.toString('utf8');
  const entries = text === '' ? [] : text.split('\0').map(entryOf);
  if (entries.length > max) throw new TreeTooLarge(`The memory folder holds more than ${String(max)} entries, so it stays where it is.`);
  return entries;
}

function parsed(out: Buffer, batch: readonly string[], found: Map<string, Buffer>, budget: { left: number }): void {
  let at = 0;
  for (const path of batch) {
    const end = out.indexOf(10, at);
    if (end < 0 || end - at > HEADER_BYTES) throw new TreeRefused('The memory folder answer is not one Metro can trust, so it stays where it is.');
    const head = out.subarray(at, end).toString('utf8');
    at = end + 1;
    if (head === 'x') continue;
    const size = Number(head);
    if (!Number.isSafeInteger(size) || size < 0 || at + size > out.length) throw new TreeRefused('The memory folder answer is not one Metro can trust, so it stays where it is.');
    if (size > budget.left) throw new TreeTooLarge('The memory folder holds more than Metro moves, so it stays where it is.');
    budget.left -= size;
    found.set(path, Buffer.from(out.subarray(at, at + size)));
    at += size;
  }
}

function batchesOf(entries: readonly { path: string; size: number }[]): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let bytes = 0;
  for (const entry of entries) {
    if (batch.length > 0 && (batch.length >= BATCH_PATHS || bytes + entry.size > BATCH_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(entry.path);
    bytes += entry.size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

export function readTree(root: string, entries: readonly { path: string; size: number }[], access: TreeAccess = treeAccess(), total = READ_TOTAL_MAX): Map<string, Buffer> {
  if (entries.some((entry) => !safeRelative(entry.path))) throw new TreeRefused('Metro will not read a path outside the memory folder.');
  const found = new Map<string, Buffer>();
  const budget = { left: total };
  for (const batch of batchesOf(entries)) {
    const ran = run(access, READ, [root, ...batch], budget.left + batch.length * HEADER_BYTES);
    if (ran.status !== 0) throw new Error(`the memory folder could not be read as the agent: ${ran.stderr || `exit ${String(ran.status)}`}`);
    parsed(ran.stdout, batch, found, budget);
  }
  return found;
}
