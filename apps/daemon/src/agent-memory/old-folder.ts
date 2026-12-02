import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMemoryPath, MEMORY_INDEX } from '@metro-labs/core/memory-path';
import { existsSync as agentExists, readdirEntries, readFileSync as readAgentText, readRange, realpathSync, statSync } from '../agent-user/agent-fs.js';
import { moveIntoHome } from '../agent-user/home-fs.js';
import type { ImportEntry } from './api.js';

const FILES_MAX = 20_000;
const DEPTH_MAX = 8;
const BYTES_MAX = 512 * 1024 * 1024;
const NOTE_MAX = 1024 * 1024;
const TEXT_BUDGET = 40 * 1024 * 1024;

export interface OldFolder {
  path: string;
  project: string | null;
  removable: boolean;
}

export interface OldFile {
  path: string;
  size: number;
}

export interface Walk {
  files: OldFile[];
  links: number;
}

const decoder = new TextDecoder('utf-8', { fatal: true });

export function utf8(bytes: Uint8Array): string | null {
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

function customDir(claude: string, home: string): string | null {
  try {
    const settings: unknown = JSON.parse(readAgentText(join(claude, 'settings.json'), 'utf8'));
    const dir = typeof settings === 'object' && settings !== null ? (settings as { autoMemoryDirectory?: unknown }).autoMemoryDirectory : undefined;
    if (typeof dir !== 'string' || dir.trim() === '') return null;
    const given = dir.trim();
    if (given.startsWith('~/')) return join(home, given.slice(2));
    return given.startsWith('/') ? given : null;
  } catch {
    return null;
  }
}

function realHome(home: string): string {
  try {
    return realpathSync(home);
  } catch {
    return home;
  }
}

export const projectOf = (home: string): string => realHome(home).replace(/[^A-Za-z0-9]/g, '-');

export function oldFolderOf(claude: string, home: string): OldFolder {
  const custom = customDir(claude, home);
  if (custom !== null) return { path: custom, project: null, removable: false };
  const project = projectOf(home);
  return { path: join(claude, 'projects', project, 'memory'), project, removable: true };
}

export class TooLarge extends Error {}

function walkInto(dir: string, prefix: string, depth: number, out: Walk): void {
  for (const entry of readdirEntries(dir)) {
    const path = `${prefix}${entry.name}`;
    if (entry.isSymbolicLink()) out.links += 1;
    else if (entry.isDirectory() && depth < DEPTH_MAX) walkInto(join(dir, entry.name), `${path}/`, depth + 1, out);
    else if (entry.isFile()) out.files.push({ path, size: statSync(join(dir, entry.name)).size });
    if (out.files.length > FILES_MAX) throw new TooLarge(`The memory folder holds more than ${String(FILES_MAX)} files, so it stays where it is.`);
  }
}

export function walkOld(folder: string): Walk {
  const walk: Walk = { files: [], links: 0 };
  if (!agentExists(folder)) return walk;
  walkInto(folder, '', 0, walk);
  const bytes = walk.files.reduce((sum, file) => sum + file.size, 0);
  if (bytes > BYTES_MAX) throw new TooLarge('The memory folder holds more than 512 MiB, so it stays where it is.');
  return walk;
}

export const readOld = (folder: string, file: OldFile): Buffer => readRange(join(folder, ...file.path.split('/')), 0, file.size);

const backupFile = (backup: string, path: string): string => join(backup, ...path.split('/'));

function placeBackup(backup: string, path: string, bytes: Buffer): void {
  const file = backupFile(backup, path);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, bytes, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function snapshotOld(folder: string, backup: string): Walk {
  const walk = walkOld(folder);
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  chmodSync(backup, 0o700);
  for (const file of walk.files) placeBackup(backup, file.path, readOld(folder, file));
  return walk;
}

export function backupBytes(backup: string, path: string): Buffer | null {
  try {
    const file = backupFile(backup, path);
    return lstatSync(file).isFile() ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

function walkBackupInto(dir: string, prefix: string, depth: number, out: OldFile[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory() && depth < DEPTH_MAX) walkBackupInto(join(dir, entry.name), `${path}/`, depth + 1, out);
    else if (entry.isFile()) out.push({ path, size: lstatSync(join(dir, entry.name)).size });
  }
}

export function walkBackup(backup: string): OldFile[] {
  const files: OldFile[] = [];
  if (existsSync(backup)) walkBackupInto(backup, '', 0, files);
  return files;
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const importOrder = (a: { path: string }, b: { path: string }): number => (a.path === MEMORY_INDEX ? 0 : 1) - (b.path === MEMORY_INDEX ? 0 : 1) || byCode(a.path, b.path);

export function importEntries(backup: string, files: readonly OldFile[]): ImportEntry[] {
  let budget = TEXT_BUDGET;
  return [...files].sort(importOrder).map((file): ImportEntry => {
    if (!isMemoryPath(file.path) || file.size > NOTE_MAX || file.size > budget) return { path: file.path, size: file.size };
    const bytes = backupBytes(backup, file.path);
    const text = bytes === null ? null : utf8(bytes);
    if (text === null) return { path: file.path, size: file.size };
    budget -= file.size;
    return { path: file.path, text };
  });
}

export function keepNotMoved(folder: string, paths: readonly string[], target: string, known: ReadonlySet<string>): number {
  let kept = 0;
  for (const path of paths) {
    if (!known.has(path)) continue;
    const from = join(folder, ...path.split('/'));
    if (!agentExists(from)) continue;
    moveIntoHome(from, join(target, ...path.split('/')));
    kept += 1;
  }
  return kept;
}
