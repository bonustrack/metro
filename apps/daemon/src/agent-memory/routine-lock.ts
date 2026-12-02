import { join } from 'node:path';
import { readFileSync, statSync } from '../agent-user/agent-fs.js';
import { claimHomeFile, removeHome } from '../agent-user/home-fs.js';

const STALE_MS = 2 * 60 * 60_000;
const EMPTY_GRACE_MS = 5_000;

export const routineLockPath = (home: string): string => join(home, '.metro', 'memory-routine.lock');

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function held(path: string, now: number): boolean {
  try {
    const age = now - statSync(path).mtimeMs;
    if (age >= STALE_MS) return false;
    const text = readFileSync(path, 'utf8').trim();
    if (text === '') return age < EMPTY_GRACE_MS;
    const pid = Number(text);
    return !Number.isInteger(pid) || pid <= 0 || pidAlive(pid);
  } catch {
    return false;
  }
}

export function claimRoutineLock(path: string, now = Date.now()): boolean {
  if (claimHomeFile(path, String(process.pid))) return true;
  if (held(path, now)) return false;
  removeHome(path);
  return claimHomeFile(path, String(process.pid));
}

export function releaseRoutineLock(path: string): void {
  try {
    if (readFileSync(path, 'utf8').trim() !== String(process.pid)) return;
  } catch {
    return;
  }
  removeHome(path);
}
