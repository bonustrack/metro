import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { runningAsMetro } from '../metro-user/privilege.js';
import { endProcess, idleWatch, runCommand, type AgentRun } from './agent-async.js';
import { shAsSync } from './agent-sync.js';
import { agentUser, asUser, SH, type AgentUser } from './user.js';

export interface AgentStat {
  size: number;
  mtime: Date;
  mtimeMs: number;
  mode: number;
  isFile: () => boolean;
  isDirectory: () => boolean;
  isSymbolicLink: () => boolean;
}

export interface AgentDirent {
  name: string;
  isFile: () => boolean;
  isDirectory: () => boolean;
  isSymbolicLink: () => boolean;
}

const MAX_OUTPUT = 256 * 1024 * 1024;
const LISTING_MAX = 16 * 1024 * 1024;
const LINE_MAX = 64 * 1024;
const READ_TIMEOUT_MS = 20_000;
const STREAM_IDLE_MS = 60_000;
const KINDS = new Set(['f', 'd', 'l', 'p', 's', 'c', 'b', 'D']);

const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null)?.code;

const refused = (err: unknown): boolean => {
  const code = codeOf(err);
  return (code === 'EACCES' || code === 'EPERM') && runningAsMetro();
};

const realHome = new Map<string, string>();

function homeOf(user: AgentUser): string {
  let real = realHome.get(user.home);
  if (real === undefined) {
    try {
      real = fs.realpathSync(user.home);
    } catch {
      real = resolve(user.home);
    }
    realHome.set(user.home, real);
  }
  return real;
}

const within = (home: string, path: string): boolean => path === home || path.startsWith(`${home}${sep}`);

function realOf(path: string, fd: number | undefined): string | null {
  if (fd !== undefined) return fs.readlinkSync(`/proc/self/fd/${String(fd)}`);
  try {
    return fs.realpathSync(path);
  } catch (err) {
    if (codeOf(err) === 'ENOENT' || codeOf(err) === 'ENOTDIR') return null;
    throw err;
  }
}

export function escapesHome(path: string, user: AgentUser, fd?: number): boolean {
  const home = homeOf(user);
  const asked = resolve(path);
  if (!within(resolve(user.home), asked) && !within(home, asked)) return false;
  const real = realOf(path, fd);
  return real !== null && !within(home, real);
}

const confinedUser = (): AgentUser | null => (runningAsMetro() ? agentUser() : null);

function outside(path: string): Error {
  const err = new Error(`${path} leads out of the agent's home, so metro reads it as the agent`) as Error & { code: string };
  err.code = 'EACCES';
  return err;
}

function guardPath(path: string, fd?: number): void {
  const user = confinedUser();
  if (user !== null && escapesHome(path, user, fd)) throw outside(path);
}

function openGuarded(path: string): number {
  const fd = fs.openSync(path, 'r');
  try {
    guardPath(path, fd);
    return fd;
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
}

function coded(message: string, code: string): Error {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function answered(run: AgentRun, args: string[], failure: string): Buffer {
  if (run.status !== 0) throw coded(run.stderr || `no such file or directory, ${args[0] ?? ''}`, run.status === 66 ? 'ENOENT' : failure);
  return run.stdout;
}

const asAgentSh = (script: string, args: string[], failure = 'ENOENT', outputMax = MAX_OUTPUT): Buffer =>
  answered(shAsSync(agentUser(), script, args, { timeoutMs: READ_TIMEOUT_MS, outputMax }), args, failure);

const asAgentShAsync = async (script: string, args: string[], outputMax: number): Promise<Buffer> =>
  answered(await runCommand(asUser(agentUser(), SH, ['-c', script, 'metro', ...args]), 'sh', { timeoutMs: READ_TIMEOUT_MS, outputMax }), args, 'ENOENT');

const untrusted = (path: string): Error => coded(`the agent answered something Metro will not use for ${path}`, 'EIO');

function viaAgent<T>(native: () => T, fallback: () => T): T {
  try {
    return native();
  } catch (err) {
    if (!refused(err)) throw err;
    return fallback();
  }
}

async function viaAgentAsync<T>(native: () => T, fallback: () => Promise<T>): Promise<T> {
  try {
    return native();
  } catch (err) {
    if (!refused(err)) throw err;
    return fallback();
  }
}

const EXISTS = 'test -e "$1"';

function hereNative(path: string): 'yes' | 'no' | 'ask' {
  try {
    guardPath(path);
    fs.accessSync(path, fs.constants.F_OK);
    return 'yes';
  } catch (err) {
    return refused(err) ? 'ask' : 'no';
  }
}

export function existsSync(path: string): boolean {
  const here = hereNative(path);
  if (here !== 'ask') return here === 'yes';
  try {
    asAgentSh(EXISTS, [path], 'ENOENT', LINE_MAX);
    return true;
  } catch {
    return false;
  }
}

export async function existsAsync(path: string): Promise<boolean> {
  const here = hereNative(path);
  if (here !== 'ask') return here === 'yes';
  return asAgentShAsync(EXISTS, [path], LINE_MAX).then(() => true, () => false);
}

export function changeMark(path: string): string | null {
  try {
    guardPath(path);
    const stat = fs.statSync(path, { bigint: true });
    return `${String(stat.ino)}:${String(stat.size)}:${String(stat.mtimeNs)}:${String(stat.ctimeNs)}`;
  } catch (err) {
    return codeOf(err) === 'ENOENT' ? 'absent' : null;
  }
}

const kindTests = (kind: string): Pick<AgentStat, 'isFile' | 'isDirectory' | 'isSymbolicLink'> => ({
  isFile: () => kind === 'f',
  isDirectory: () => kind === 'd',
  isSymbolicLink: () => kind === 'l',
});

const TYPE_BITS = 0o170000;
const STAT_KINDS: Record<number, string> = { 0o100000: 'f', 0o040000: 'd', 0o120000: 'l' };
const STAT_RE = /^(\d{1,15}) (-?\d{1,12}) ([0-9a-f]{1,8})$/;

export function agentStatOf(out: string, path: string): AgentStat {
  const found = STAT_RE.exec(out.trim());
  if (found === null) throw untrusted(path);
  const [, size = '', mtime = '', raw = ''] = found;
  const mode = parseInt(raw, 16);
  const ms = Number(mtime) * 1000;
  return { size: Number(size), mtime: new Date(ms), mtimeMs: ms, mode, ...kindTests(STAT_KINDS[mode & TYPE_BITS] ?? 'o') };
}

const agentStat = (path: string, follow: boolean): AgentStat =>
  agentStatOf(asAgentSh(`stat ${follow ? '-L ' : ''}-c "%s %Y %f" -- "$1"`, [path], 'ENOENT', LINE_MAX).toString('utf8'), path);

export function realPathOf(out: string, path: string): string {
  const real = out.endsWith('\n') ? out.slice(0, -1) : out;
  if (!real.startsWith('/') || real.includes('\0') || real.includes('\n')) throw untrusted(path);
  return real;
}

export const statSync = (path: string): AgentStat =>
  viaAgent(
    () => {
      guardPath(path);
      return fs.statSync(path);
    },
    () => agentStat(path, true),
  );

export const realpathSync = (path: string): string =>
  viaAgent(
    () => {
      guardPath(path);
      return fs.realpathSync(path);
    },
    () => realPathOf(asAgentSh('realpath -e -- "$1"', [path], 'ENOENT', LINE_MAX).toString('utf8'), path),
  );

export function readFileSync(path: string, encoding: 'utf8'): string {
  return viaAgent(
    () => {
      const fd = openGuarded(path);
      try {
        return fs.readFileSync(fd, encoding);
      } finally {
        fs.closeSync(fd);
      }
    },
    () => asAgentSh('if test -x "${1%/*}" && ! test -e "$1" && ! test -L "$1"; then exit 66; fi; cat -- "$1"', [path], 'EIO').toString('utf8'),
  );
}

function nativeRange(path: string, start: number, length: number): Buffer {
  const fd = openGuarded(path);
  try {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, start));
  } finally {
    fs.closeSync(fd);
  }
}

const RANGE = 'tail -c +"$2" -- "$1" | head -c "$3"';

const rangeArgs = (path: string, start: number, length: number): string[] => [path, String(start + 1), String(length)];

export const readRange = (path: string, start: number, length: number): Buffer =>
  viaAgent(() => nativeRange(path, start, length), () => asAgentSh(RANGE, rangeArgs(path, start, length), 'ENOENT', Math.max(length, 1)));

export const readRangeAsync = (path: string, start: number, length: number): Promise<Buffer> =>
  viaAgentAsync(() => nativeRange(path, start, length), () => asAgentShAsync(RANGE, rangeArgs(path, start, length), Math.max(length, 1)));

export interface TreeFile {
  path: string;
  size: number;
  mtimeMs: number;
}

function nativeTree(root: string, prefix: string, depth: number, out: TreeFile[]): void {
  for (const entry of fs.readdirSync(prefix === '' ? root : join(root, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory() && depth > 1) nativeTree(root, path, depth - 1, out);
    else if (entry.isFile()) {
      const stat = fs.lstatSync(join(root, path));
      out.push({ path, size: stat.size, mtimeMs: stat.mtimeMs });
    }
  }
}

export function treeOf(out: Buffer): TreeFile[] {
  const fields = out.toString('utf8').split('\0');
  const files: TreeFile[] = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const size = Number(fields[i + 1]);
    const mtimeMs = Math.round(Number(fields[i + 2]) * 1000);
    const path = fields[i] ?? '';
    if (path !== '' && Number.isSafeInteger(size) && size >= 0 && Number.isFinite(mtimeMs)) files.push({ path, size, mtimeMs });
  }
  return files;
}

export const listTree = (root: string, depth: number): Promise<TreeFile[]> =>
  viaAgentAsync(
    () => {
      guardPath(root);
      const out: TreeFile[] = [];
      nativeTree(root, '', depth, out);
      return out;
    },
    async () => treeOf(await asAgentShAsync('find -H "$1" -mindepth 1 -maxdepth "$2" -type f -printf "%P\\0%s\\0%T@\\0"', [root, String(depth)], LISTING_MAX)),
  );

export function readdirNames(path: string): string[] {
  return readdirEntries(path).map((e) => e.name);
}

export function readdirEntries(path: string): AgentDirent[] {
  return viaAgent(
    () => {
      guardPath(path);
      return fs.readdirSync(path, { withFileTypes: true });
    },
    () => direntsOf(asAgentSh('find -H "$1" -mindepth 1 -maxdepth 1 -printf "%y\\t%f\\0"', [path], 'ENOENT', LISTING_MAX)),
  );
}

const usableName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !name.includes('/');

export function direntsOf(out: Buffer): AgentDirent[] {
  return out
    .toString('utf8')
    .split('\0')
    .flatMap((line) => {
      const kind = line.slice(0, 1);
      const name = line.slice(2);
      return line.slice(1, 2) === '\t' && KINDS.has(kind) && usableName(name) ? [{ name, ...kindTests(kind) }] : [];
    });
}

export function streamAsAgent(path: string, idleMs = STREAM_IDLE_MS, user = agentUser()): Readable {
  const [file, argv] = asUser(user, 'cat', ['--', path]);
  const child = spawn(file, argv, { stdio: ['ignore', 'pipe', 'ignore'], cwd: '/' });
  const out = new PassThrough();
  const state = { ended: false, exited: false, code: null as number | null, done: false };
  const settle = (err: Error | null): void => {
    if (state.done) return;
    state.done = true;
    idle.stop();
    if (err === null) {
      out.end();
      return;
    }
    if (!state.exited) endProcess(child);
    child.stdout.destroy();
    out.destroy(err);
  };
  const idle = idleWatch(idleMs, (watch) => {
    if (out.writableNeedDrain) watch.touch();
    else settle(new Error(`${path} stopped arriving from the agent side, so the copy was cut`));
  });
  const finish = (): void => {
    if (state.ended && state.exited) settle(state.code === 0 ? null : new Error(`${path} could not be read whole as the agent`));
  };
  child.stdout.on('data', () => {
    idle.touch();
  });
  child.stdout.on('end', () => {
    state.ended = true;
    finish();
  });
  child.stdout.pipe(out, { end: false });
  child.on('error', settle);
  child.on('exit', (code) => {
    state.exited = true;
    state.code = code;
    if (code === 0) finish();
    else settle(new Error(`${path} could not be read whole as the agent`));
  });
  out.on('close', () => {
    settle(new Error('the reader left'));
  });
  return out;
}

export function createReadStream(path: string): Readable {
  try {
    return fs.createReadStream(path, { fd: openGuarded(path) });
  } catch (err) {
    if (!refused(err)) return fs.createReadStream(path);
    return streamAsAgent(path);
  }
}

export function readAsAgent(path: string, maxBytes: number): Buffer | null {
  if (!runningAsMetro() || agentUser() === null) {
    try {
      const st = fs.statSync(path);
      if (!st.isFile()) return null;
      const start = Math.max(0, st.size - maxBytes);
      const fd = fs.openSync(path, 'r');
      try {
        const buffer = Buffer.alloc(st.size - start);
        return buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, start));
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return null;
    }
  }
  try {
    return asAgentSh('[ -f "$1" ] && tail -c "$2" -- "$1"', [path, String(maxBytes)], 'ENOENT', Math.max(maxBytes, 1));
  } catch {
    return null;
  }
}
