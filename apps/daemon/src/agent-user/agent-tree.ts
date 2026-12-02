import { spawnSync } from 'node:child_process';
import { agentUser, agentUserExpected, asUser, type AgentUser } from './user.js';

export type EntryKind = 'file' | 'dir' | 'link' | 'other';

export interface TreeEntry {
  path: string;
  kind: EntryKind;
  size: number;
}

export class TreeTooLarge extends Error {}

const OUTPUT_MAX = 640 * 1024 * 1024;
const BATCH_PATHS = 200;
const BATCH_BYTES = 64 * 1024 * 1024;
const MISSING = 3;
const TOO_MANY = 4;

const WALK = [
  'const fs = require("fs");',
  'const path = require("path");',
  'const [root, maxText] = process.argv.slice(1);',
  'const max = Number(maxText);',
  'try { fs.lstatSync(root); } catch { process.exit(3); }',
  'const out = [];',
  'const walk = (dir, prefix) => {',
  '  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {',
  '    if (out.length > max) process.exit(4);',
  '    const rel = prefix + e.name;',
  '    const full = path.join(dir, e.name);',
  '    if (e.isSymbolicLink()) out.push(["l", 0, rel]);',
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
}

export function treeAccess(): TreeAccess {
  const user = agentUser();
  if (user === null && agentUserExpected()) throw new Error('The agent user is missing, so Metro reads nothing of the agent memory folder.');
  return { user };
}

function run(access: TreeAccess, script: string, args: readonly string[]): { status: number | null; stdout: Buffer; stderr: string } {
  const [file, argv] = asUser(access.user, 'node', ['-e', script, ...args]);
  const ran = spawnSync(file, argv, { maxBuffer: OUTPUT_MAX, stdio: ['ignore', 'pipe', 'pipe'], cwd: '/' });
  if (ran.error !== undefined) throw ran.error;
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr.toString('utf8').trim().split('\n').at(-1) ?? '' };
}

const KINDS: Record<string, EntryKind> = { f: 'file', d: 'dir', l: 'link' };

export function walkTree(root: string, max: number, access: TreeAccess = treeAccess()): TreeEntry[] | null {
  const ran = run(access, WALK, [root, String(max)]);
  if (ran.status === MISSING) return null;
  if (ran.status === TOO_MANY) throw new TreeTooLarge(`The memory folder holds more than ${String(max)} entries, so it stays where it is.`);
  if (ran.status !== 0) throw new Error(`the memory folder could not be listed as the agent: ${ran.stderr || `exit ${String(ran.status)}`}`);
  const text = ran.stdout.toString('utf8');
  if (text === '') return [];
  return text.split('\0').map((line) => {
    const [kind = '', size = '0', ...rest] = line.split('\t');
    return { path: rest.join('\t'), kind: KINDS[kind] ?? 'other', size: Number(size) };
  });
}

function parsed(out: Buffer, batch: readonly string[], found: Map<string, Buffer>): void {
  let at = 0;
  for (const path of batch) {
    const end = out.indexOf(10, at);
    if (end < 0) return;
    const head = out.subarray(at, end).toString('utf8');
    at = end + 1;
    if (head === 'x') continue;
    const size = Number(head);
    if (!Number.isInteger(size) || size < 0 || at + size > out.length) return;
    found.set(path, out.subarray(at, at + size));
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

export function readTree(root: string, entries: readonly { path: string; size: number }[], access: TreeAccess = treeAccess()): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  for (const batch of batchesOf(entries)) {
    const ran = run(access, READ, [root, ...batch]);
    if (ran.status !== 0) throw new Error(`the memory folder could not be read as the agent: ${ran.stderr || `exit ${String(ran.status)}`}`);
    parsed(ran.stdout, batch, found);
  }
  return found;
}
