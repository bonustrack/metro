import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, linkSync, lstatSync, mkdirSync, renameSync, rmdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { dirname } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { errMsg } from '@metro-labs/core/log';
import { writeAtomic } from '@metro-labs/core/secure-fs';
import { endProcess, idleWatch, lastLine, runCommand, type AgentRun, type RunLimits } from './agent-async.js';
import { shAsSync } from './agent-sync.js';
import { agentUser, asUser, SH, type AgentUser } from './user.js';

const WRITE_LIMITS: RunLimits = { timeoutMs: 30_000, outputMax: 64 * 1024 };
const RECEIVE_IDLE_MS = 60_000;
const COPY_LIMITS: RunLimits = { timeoutMs: 120_000, outputMax: 64 };
const CHECK_LIMITS: RunLimits = { timeoutMs: 10_000, outputMax: 64 };
const SWEEP_LIMITS: RunLimits = { timeoutMs: 120_000, outputMax: 4 * 1024 * 1024 };
const CUT_LIMITS: RunLimits = { timeoutMs: 300_000, outputMax: 4096 };
const SIZE_RE = /^\d{1,15}$/;
const TEMP_RE = /^\.metro-[A-Za-z0-9]{6}$/;

const WRITE = [
  'set -e',
  'mkdir -p -- "$(dirname -- "$1")"',
  'tmp=$(mktemp -- "$1.metro-XXXXXX")',
  'trap \'rm -f -- "$tmp"\' EXIT',
  'cat > "$tmp"',
  'chmod -- "$2" "$tmp"',
  'if [ -n "$3" ]; then touch -d "@$3" -- "$tmp"; fi',
  'mv -f -- "$tmp" "$1"',
  'trap - EXIT',
].join('\n');

const WRITE_NEW = [
  'set -e',
  'mkdir -p -- "$(dirname -- "$1")"',
  'tmp=$(mktemp -- "$1.metro-XXXXXX")',
  'trap \'rm -f -- "$tmp"\' EXIT',
  'cat > "$tmp"',
  'chmod -- "$2" "$tmp"',
  '[ "$(wc -c < "$tmp" | tr -d " ")" = "$3" ]',
  'ln -- "$tmp" "$1"',
].join('\n');

const octal = (mode: number): string => mode.toString(8);
const epoch = (mtime: Date | undefined): string => (mtime === undefined ? '' : String(Math.floor(mtime.getTime() / 1000)));

function runAs(user: AgentUser, script: string, args: string[], input?: string): void {
  const run = shAsSync(user, script, args, { ...WRITE_LIMITS, input });
  if (run.status !== 0) throw new Error(`as ${user.name}: ${run.stderr || `exit ${String(run.status)}`}`);
}

export function writeHomeText(path: string, text: string, mode = 0o644, mtime?: Date, user = agentUser()): void {
  if (user !== null) {
    runAs(user, WRITE, [path, octal(mode), epoch(mtime)], text);
    return;
  }
  writeAtomic(path, text, mode);
  if (mtime !== undefined) utimesSync(path, mtime, mtime);
}

export function removeHome(path: string, recursive = false, user = agentUser()): void {
  if (user !== null) {
    runAs(user, recursive ? 'rm -rf -- "$1"' : 'rm -f -- "$1"', [path]);
    return;
  }
  rmSync(path, { recursive, force: true });
}

export function removeHomeFiles(paths: readonly string[], user = agentUser()): void {
  if (paths.length === 0) return;
  if (user !== null) {
    runAs(user, 'rm -f -- "$@"', [...paths]);
    return;
  }
  for (const path of paths) rmSync(path, { force: true });
}

export function removeEmptyHomeDirs(dirs: readonly string[], user = agentUser()): void {
  if (dirs.length === 0) return;
  if (user !== null) {
    runAs(user, 'for d in "$@"; do rmdir -- "$d" 2>/dev/null || true; done', [...dirs]);
    return;
  }
  for (const dir of dirs) {
    try {
      rmdirSync(dir);
    } catch {
      continue;
    }
  }
}

export function moveHome(from: string, to: string, user = agentUser()): void {
  if (user !== null) {
    runAs(user, 'mv -f -- "$1" "$2"', [from, to]);
    return;
  }
  renameSync(from, to);
}

function exitOf(child: ChildProcess): Promise<Error | null> {
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-4096);
  });
  return new Promise<Error | null>((resolve) => {
    child.on('error', resolve);
    child.on('exit', (status) => {
      resolve(status === 0 ? null : new Error(lastLine(stderr) || `exit ${String(status)}`));
    });
  });
}

async function receiveAs(user: AgentUser, script: string, args: string[], source: Readable, idleMs: number): Promise<void> {
  const [file, argv] = asUser(user, SH, ['-c', script, 'metro', ...args]);
  const child = spawn(file, argv, { stdio: ['pipe', 'ignore', 'pipe'], cwd: '/' });
  const ran = exitOf(child);
  const ticker = new Transform({
    transform: (chunk: Buffer, _encoding, done) => {
      idle.touch();
      done(null, chunk);
    },
  });
  const stalled = new Error('nothing arrived or was written for too long, so the file was not kept');
  let idled = false;
  const idle = idleWatch(idleMs, () => {
    idled = true;
    if (child.exitCode !== null || child.signalCode !== null) ticker.destroy(stalled);
    else {
      child.once('exit', () => {
        ticker.destroy(stalled);
      });
      endProcess(child);
    }
  });
  const piped = await pipeline(source, ticker, child.stdin).then(
    () => null,
    (err: unknown) => err,
  );
  const failure = await ran;
  idle.stop();
  if (idled) throw stalled;
  if (piped !== null) throw piped instanceof Error ? piped : new Error(errMsg(piped));
  if (failure !== null) throw new Error(`as ${user.name}: ${failure.message}`);
}

export async function receiveHomeFile(path: string, source: Readable, mode = 0o600, user = agentUser(), idleMs = RECEIVE_IDLE_MS): Promise<void> {
  if (user !== null) {
    await receiveAs(user, WRITE, [path, octal(mode), ''], source, idleMs);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.metro-${String(process.pid)}.part`;
  try {
    await pipeline(source, createWriteStream(tmp, { mode }));
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export async function receiveNewHomeFile(path: string, source: Readable, size: number, mode = 0o600, user = agentUser(), idleMs = RECEIVE_IDLE_MS): Promise<void> {
  if (user !== null) {
    await receiveAs(user, WRITE_NEW, [path, octal(mode), String(size)], source, idleMs);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.metro-${randomBytes(6).toString('hex')}`;
  try {
    await pipeline(source, createWriteStream(tmp, { mode, flags: 'wx' }));
    if (statSync(tmp).size !== size) throw new Error(`the file came to another size than the ${String(size)} bytes expected, so it was not kept`);
    linkSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

const COPY = [
  'set -e',
  'src=$(realpath -- "$1")',
  'if [ "$src" != "$1" ]; then case "$src" in "$2"/*) ;; *) exit 3 ;; esac; fi',
  '[ -f "$src" ]',
  'mkdir -p -- "$(dirname -- "$3")"',
  'tmp=$(mktemp -- "$3.metro-XXXXXX")',
  'trap \'rm -f -- "$tmp"\' EXIT',
  'head -c "$(($4 + 1))" -- "$src" > "$tmp"',
  'size=$(wc -c < "$tmp" | tr -d " ")',
  '[ "$size" -le "$4" ]',
  'chmod 600 "$tmp"',
  'mv -f -- "$tmp" "$3"',
  'trap - EXIT',
  'printf "%s" "$size"',
].join('\n');

async function shRun(user: AgentUser | null, script: string, args: string[], limits: RunLimits, refusal: string): Promise<AgentRun> {
  let ran: AgentRun;
  try {
    ran = await runCommand(asUser(user, SH, ['-c', script, 'metro', ...args]), 'sh', limits);
  } catch (err) {
    throw new Error(`${refusal} (${errMsg(err)})`);
  }
  if (ran.status !== 0) throw new Error(refusal);
  return ran;
}

export async function copyIntoHome(from: string, to: string, home: string, max: number, user = agentUser()): Promise<number> {
  const refusal = 'the file could not be copied as the agent';
  const said = (await shRun(user, COPY, [from, home, to, String(max)], COPY_LIMITS, refusal)).stdout.toString('utf8');
  const size = Number(said);
  if (!SIZE_RE.test(said) || size > max) throw new Error(refusal);
  return size;
}

const CHECK = [
  'src=$(realpath -- "$1" 2>/dev/null) || exit 4',
  'if [ ! -e "$src" ]; then exit 4; fi',
  'if [ "$src" != "$1" ]; then case "$src" in "$2"/*) ;; *) exit 3 ;; esac; fi',
  'if [ -d "$src" ]; then exit 5; fi',
  'if [ ! -f "$src" ]; then exit 6; fi',
  'if [ ! -r "$src" ]; then exit 7; fi',
  'wc -c < "$src" | tr -d " "',
].join('\n');

export type HomeFileCheck = 'ok' | 'missing' | 'link' | 'folder' | 'special' | 'unreadable' | 'large';

const CHECKED: Readonly<Record<number, HomeFileCheck>> = { 3: 'link', 4: 'missing', 5: 'folder', 6: 'special', 7: 'unreadable' };

export async function checkHomeFile(path: string, home: string, max: number, user = agentUser()): Promise<HomeFileCheck> {
  const ran = await runCommand(asUser(user, SH, ['-c', CHECK, 'metro', path, home]), 'sh', CHECK_LIMITS);
  const said = ran.stdout.toString('utf8').trim();
  if (ran.status !== 0 || !SIZE_RE.test(said)) return CHECKED[ran.status ?? -1] ?? 'unreadable';
  return Number(said) > max ? 'large' : 'ok';
}

const SWEEP = [
  '[ -d "$1" ] && [ ! -L "$1" ] || exit 0',
  'find -P "$1" -mindepth 1 ! -type d -mmin +"$2" -print -delete',
  'find -P "$1" -mindepth 1 -type d -empty -mmin +"$3" -delete',
].join('\n');

export async function sweepHome(dir: string, olderMinutes: number, emptyMinutes: number, user = agentUser()): Promise<number> {
  const ran = await shRun(user, SWEEP, [dir, String(olderMinutes), String(emptyMinutes)], SWEEP_LIMITS, 'old files could not be removed as the agent');
  return ran.stdout.toString('utf8').split('\n').filter((line) => line !== '').length;
}

const CUT = [
  'set -e',
  'if [ ! -f "$1" ] || [ -L "$1" ]; then exit 3; fi',
  'tmp=$(mktemp -- "$1.metro-XXXXXX")',
  'trap \'rm -f -- "$tmp"\' EXIT',
  'tail -c +"$(($2 + 1))" -- "$1" > "$tmp"',
  'size=$(wc -c < "$tmp" | tr -d " ")',
  '[ "$size" -eq "$3" ]',
  'chmod 600 "$tmp"',
  'trap - EXIT',
  'printf "%s" "$tmp"',
].join('\n');

const REPLACE = ['set -e', 'if [ ! -f "$1" ] || [ -L "$1" ] || [ ! -f "$2" ] || [ -L "$2" ]; then exit 3; fi', 'mv -f -- "$1" "$2"'].join('\n');

async function cutHere(path: string, from: number, size: number, refusal: string): Promise<string> {
  if (!lstatSync(path).isFile()) throw new Error(refusal);
  const temp = `${path}.metro-${String(process.pid)}.cut`;
  try {
    await pipeline(createReadStream(path, { start: from }), createWriteStream(temp, { mode: 0o600 }));
    if (statSync(temp).size !== size) throw new Error(refusal);
    return temp;
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

export async function cutHomeFile(path: string, from: number, size: number, user = agentUser()): Promise<string> {
  const refusal = 'the end of the file could not be copied as the agent';
  if (user === null) return cutHere(path, from, size, refusal);
  const temp = (await shRun(user, CUT, [path, String(from), String(size)], CUT_LIMITS, refusal)).stdout.toString('utf8');
  if (!temp.startsWith(path) || !TEMP_RE.test(temp.slice(path.length))) throw new Error(refusal);
  return temp;
}

export function replaceHomeFile(temp: string, path: string, user = agentUser()): void {
  if (user !== null) {
    runAs(user, REPLACE, [temp, path]);
    return;
  }
  if (!lstatSync(temp).isFile() || !lstatSync(path).isFile()) throw new Error('the file could not be replaced');
  renameSync(temp, path);
}
