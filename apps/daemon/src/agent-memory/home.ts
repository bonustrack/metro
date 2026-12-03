import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isMemoryPath } from '@metro-labs/core/memory-path';
import { MEMORY_FOLDER } from '../agent-user/metro-home.js';
import { agentUserExpected } from '../agent-user/user.js';
import { agentsDir } from '../agents/files.js';

const OPEN_DIR = 0o755;
const PLAIN_FILE = 0o644;
const NOTES = 'notes';
const STAGING = '.staging';
const SCAN_DEPTH = 6;

export function memoryHome(): string {
  const explicit = process.env.METRO_MEMORY_HOME?.trim();
  if (explicit !== undefined && explicit !== '') return explicit;
  return agentUserExpected() ? join(homedir(), MEMORY_FOLDER) : join(dirname(agentsDir()), MEMORY_FOLDER);
}

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function openDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: OPEN_DIR });
  chmodSync(path, OPEN_DIR);
}

function isDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

export class CopyFolder {
  readonly root: string;
  private readonly staging: string;
  private serial = 0;

  constructor(readonly home: string) {
    this.root = join(home, NOTES);
    this.staging = join(home, STAGING);
  }

  private fileOf(path: string): string {
    if (!isMemoryPath(path)) throw new Error('not a note path');
    return join(this.root, ...path.split('/'));
  }

  prepare(): void {
    openDir(this.home);
    openDir(this.root);
    mkdirSync(this.staging, { recursive: true, mode: 0o700 });
    chmodSync(this.staging, 0o700);
  }

  write(path: string, bytes: Buffer): boolean {
    const file = this.fileOf(path);
    this.prepare();
    let parent = this.root;
    for (const part of path.split('/').slice(0, -1)) {
      parent = join(parent, part);
      if (existsSync(parent) && !isDir(parent)) return false;
      openDir(parent);
    }
    if (isDir(file)) return false;
    this.serial += 1;
    const temp = join(this.staging, `${String(process.pid)}-${String(this.serial)}.md`);
    writeFileSync(temp, bytes, { mode: PLAIN_FILE });
    chmodSync(temp, PLAIN_FILE);
    renameSync(temp, file);
    return true;
  }

  read(path: string): Buffer | null {
    try {
      const file = this.fileOf(path);
      return lstatSync(file).isFile() ? readFileSync(file) : null;
    } catch {
      return null;
    }
  }

  remove(path: string): void {
    const file = this.fileOf(path);
    if (existsSync(file) && !isDir(file)) rmSync(file, { force: true });
    this.prune(dirname(file));
  }

  private prune(dir: string): void {
    for (let at = dir; at.startsWith(`${this.root}/`); at = dirname(at)) {
      try {
        if (readdirSync(at).length > 0) return;
        rmdirSync(at);
      } catch {
        return;
      }
    }
  }

  scan(): Map<string, string> {
    const found = new Map<string, string>();
    if (isDir(this.root)) this.walk(this.root, [], found);
    return found;
  }

  private walk(dir: string, folders: string[], found: Map<string, string>): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const parts = [...folders, entry.name];
      const path = join(dir, entry.name);
      if (entry.isDirectory() && parts.length < SCAN_DEPTH) this.walk(path, parts, found);
      else if (entry.isFile()) found.set(parts.join('/'), sha256Of(readFileSync(path)));
      else found.set(parts.join('/'), '');
    }
  }

  clear(keep: ReadonlySet<string>): number {
    let removed = 0;
    for (const path of this.scan().keys()) {
      if (keep.has(path)) continue;
      const file = join(this.root, ...path.split('/'));
      rmSync(file, { recursive: true, force: true });
      this.prune(dirname(file));
      removed += 1;
    }
    return removed;
  }
}
