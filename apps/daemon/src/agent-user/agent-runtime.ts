import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

export interface RuntimeStat {
  uid: number;
  mode: number;
  isFile(): boolean;
  isDirectory(): boolean;
}

export interface RuntimeFs {
  lstat(path: string): RuntimeStat;
  realpath(path: string): string;
}

const REAL_FS: RuntimeFs = { lstat: (path) => lstatSync(path), realpath: (path) => realpathSync(path) };

const GROUP_OR_OTHERS_WRITE = 0o022;
const OTHERS_EXECUTE = 0o001;

export const runtimeCandidates = (): string[] => [process.execPath, '/usr/local/bin/bun', '/usr/local/bin/node', '/usr/bin/node'];

const rootOwned = (stat: RuntimeStat): boolean => stat.uid === 0 && (stat.mode & GROUP_OR_OTHERS_WRITE) === 0;

function foldersSafe(fs: RuntimeFs, path: string): boolean {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const stat = fs.lstat(dir);
    if (!stat.isDirectory() || !rootOwned(stat)) return false;
    if (dir === dirname(dir)) return true;
  }
}

function usable(fs: RuntimeFs, candidate: string): string | null {
  if (!isAbsolute(candidate)) return null;
  try {
    const real = fs.realpath(candidate);
    const stat = fs.lstat(real);
    if (!stat.isFile() || !rootOwned(stat) || (stat.mode & OTHERS_EXECUTE) === 0) return null;
    return foldersSafe(fs, candidate) && foldersSafe(fs, real) ? real : null;
  } catch {
    return null;
  }
}

export function pickRuntime(fs: RuntimeFs = REAL_FS, candidates: readonly string[] = runtimeCandidates()): string | null {
  for (const candidate of candidates) {
    const picked = usable(fs, candidate);
    if (picked !== null) return picked;
  }
  return null;
}
