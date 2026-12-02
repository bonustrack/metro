import { join } from 'node:path';
import { claimAsAgent, peekAsAgent, removeAsAgent } from '../agent-user/agent-async.js';

const STALE_MS = 2 * 60 * 60_000;
const EMPTY_GRACE_MS = 5_000;
const PEEK_MAX = 64;

export const routineLockPath = (home: string): string => join(home, '.metro', 'memory-routine.lock');

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function held(path: string, now: number): Promise<boolean> {
  const lock = await peekAsAgent(path, PEEK_MAX);
  if (lock === null) return false;
  const age = now - lock.mtimeMs;
  if (age >= STALE_MS) return false;
  const text = lock.text.trim();
  if (text === '') return age < EMPTY_GRACE_MS;
  const pid = Number(text);
  return !Number.isInteger(pid) || pid <= 0 || pidAlive(pid);
}

export async function claimRoutineLock(path: string, now = Date.now()): Promise<boolean> {
  if (await claimAsAgent(path, String(process.pid))) return true;
  if (await held(path, now)) return false;
  await removeAsAgent([path], false);
  return claimAsAgent(path, String(process.pid));
}

export async function releaseRoutineLock(path: string): Promise<void> {
  const lock = await peekAsAgent(path, PEEK_MAX);
  if (lock?.text.trim() !== String(process.pid)) return;
  await removeAsAgent([path], false);
}
