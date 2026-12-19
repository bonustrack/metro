import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { lastLine } from './agent-async.js';
import { agentUser, asUser, SH, SYSTEM_PATH, type AgentUser } from './user.js';

const APPEND_MS = 30_000;
const MISMATCH = 3;
const SIZE_LINE = /^size (\d{1,15})$/;

const APPEND = [
  'set -e',
  `PATH=${SYSTEM_PATH}; export PATH`,
  'umask 077',
  'mkdir -p -- "$(dirname -- "$1")"',
  'size=0',
  'if [ -e "$1" ]; then size=$(wc -c < "$1" | tr -d " "); fi',
  `if [ "$size" != "$2" ]; then echo "size $size" >&2; exit ${String(MISMATCH)}; fi`,
  'cat >> "$1"',
].join('\n');

function sizeHere(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function appendHere(path: string, offset: number, bytes: Buffer): number | null {
  const size = sizeHere(path);
  if (size !== offset) return size;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, bytes, { mode: 0o600 });
  return null;
}

function appendAs(user: AgentUser, path: string, offset: number, bytes: Buffer): Promise<number | null> {
  const [file, argv] = asUser(user, SH, ['-c', APPEND, 'metro', path, String(offset)]);
  const child = spawn(file, argv, { stdio: ['pipe', 'ignore', 'pipe'], cwd: '/', timeout: APPEND_MS, killSignal: 'SIGKILL' });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-4096);
  });
  child.stdin.on('error', () => undefined);
  child.stdin.end(bytes);
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      const size = SIZE_LINE.exec(lastLine(stderr));
      if (code === 0) resolve(null);
      else if (code === MISMATCH && size?.[1] !== undefined) resolve(Number(size[1]));
      else reject(new Error(`as ${user.name}: ${lastLine(stderr) || `exit ${String(code)}`}`));
    });
  });
}

export function appendHomeAt(path: string, offset: number, bytes: Buffer, user = agentUser()): Promise<number | null> {
  return user === null ? Promise.resolve(appendHere(path, offset, bytes)) : appendAs(user, path, offset, bytes);
}
