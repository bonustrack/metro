import { spawn, type ChildProcess } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { agentUser, asUser, SH, SYSTEM_PATH, type AgentUser } from './user.js';

export class AgentOutputTooLarge extends Error {}

export class AgentTimeout extends Error {}

export interface AgentRun {
  status: number | null;
  stdout: Buffer;
  stderr: string;
}

export interface RunLimits {
  timeoutMs: number;
  outputMax: number;
}

const KILL_GRACE_MS = 5_000;
const SMALL: RunLimits = { timeoutMs: 60_000, outputMax: 64 * 1024 };

export const lastLine = (text: string): string => text.trim().split('\n').at(-1)?.slice(0, 300) ?? '';

export interface IdleWatch {
  touch: () => void;
  stop: () => void;
}

export function idleWatch(ms: number, onIdle: (watch: IdleWatch) => void): IdleWatch {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const watch: IdleWatch = {
    touch: () => {
      if (stopped) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onIdle(watch);
      }, ms);
    },
    stop: () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
  watch.touch();
  return watch;
}

export function endProcess(child: ChildProcess): void {
  child.kill('SIGTERM');
  setTimeout(() => {
    child.kill('SIGKILL');
  }, KILL_GRACE_MS).unref();
}

export function runAs(user: AgentUser | null, file: string, args: readonly string[], limits: RunLimits): Promise<AgentRun> {
  return runCommand(asUser(user, file, args), file, limits);
}

export function runCommand([cmd, argv]: [string, string[]], label: string, limits: RunLimits): Promise<AgentRun> {
  return new Promise<AgentRun>((resolve, reject) => {
    const child = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], cwd: '/' });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let failure: Error | null = null;
    let settled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const settle = (status: number | null): void => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      if (failure !== null) reject(failure);
      else resolve({ status, stdout: Buffer.concat(chunks), stderr: lastLine(stderr) });
    };
    const stop = (err: Error): void => {
      if (failure !== null) return;
      failure = err;
      child.kill('SIGTERM');
      timers.push(setTimeout(() => {
        child.kill('SIGKILL');
        child.stdout.destroy();
        child.stderr.destroy();
        settle(null);
      }, KILL_GRACE_MS));
    };
    timers.push(setTimeout(() => { stop(new AgentTimeout(`${label} did not finish in time as the agent`)); }, limits.timeoutMs));
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limits.outputMax) stop(new AgentOutputTooLarge(`${label} answered more than Metro reads at once`));
      else if (failure === null) chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4096);
    });
    child.on('error', (err) => {
      failure ??= err;
      settle(null);
    });
    child.on('close', (status) => {
      settle(status);
    });
  });
}

async function shAs(user: AgentUser, script: string, args: readonly string[], limits: RunLimits = SMALL): Promise<AgentRun> {
  return runAs(user, SH, ['-c', `PATH=${SYSTEM_PATH}; export PATH\n${script}`, 'metro', ...args], limits);
}

export interface AgentFile {
  mtimeMs: number;
  text: string;
}

const PEEK = ['[ -f "$1" ] && [ ! -L "$1" ] || exit 3', 'stat -c %Y -- "$1" || exit 2', 'head -c "$2" -- "$1"'].join('\n');

export async function peekAsAgent(path: string, max: number, user = agentUser()): Promise<AgentFile | null> {
  if (user === null) {
    try {
      const stat = await lstat(path);
      return stat.isFile() ? { mtimeMs: stat.mtimeMs, text: (await readFile(path)).subarray(0, max).toString('utf8') } : null;
    } catch {
      return null;
    }
  }
  const ran = await shAs(user, PEEK, [path, String(max)], { ...SMALL, outputMax: max + 64 });
  if (ran.status !== 0) return null;
  const text = ran.stdout.toString('utf8');
  const end = text.indexOf('\n');
  const seconds = Number(text.slice(0, end));
  return end < 0 || !Number.isFinite(seconds) ? null : { mtimeMs: seconds * 1000, text: text.slice(end + 1) };
}

export type TreeState = 'absent' | 'empty' | 'holds';

export const TREE_SCRIPT = [
  '[ -L "$1" ] && exit 4',
  '[ -e "$1" ] || exit 3',
  '[ -d "$1" ] || exit 4',
  'found=$(find -P "$1" -mindepth 1 ! -type d -print -quit) || exit 2',
  '[ -n "$found" ] && exit 4',
  'exit 0',
].join('\n');

const TREE_STATES: Record<number, TreeState> = { 0: 'empty', 3: 'absent', 4: 'holds' };
const TREE_FOLDERS_MAX = 10_000;

async function treeStateHere(path: string): Promise<TreeState> {
  try {
    const top = await lstat(path);
    if (!top.isDirectory()) return 'holds';
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
    throw err;
  }
  const folders = [path];
  for (let seen = 0; seen < TREE_FOLDERS_MAX; seen += 1) {
    const folder = folders.pop();
    if (folder === undefined) return 'empty';
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isDirectory()) return 'holds';
      folders.push(join(folder, entry.name));
    }
  }
  return 'holds';
}

export async function treeStateAsAgent(path: string, user = agentUser()): Promise<TreeState> {
  if (user === null) return treeStateHere(path);
  const ran = await shAs(user, TREE_SCRIPT, [path]);
  const state = ran.status === null ? undefined : TREE_STATES[ran.status];
  if (state === undefined) throw new Error(`as ${user.name}: ${ran.stderr || `exit ${String(ran.status)}`}`);
  return state;
}
