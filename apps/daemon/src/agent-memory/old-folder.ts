import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { isMemoryPath, MEMORY_INDEX } from '@metro-labs/core/memory-path';
import { readFileSync as readAgentText, realpathSync } from '../agent-user/agent-fs.js';
import { readTree, safeRelative, TreeRefused, TreeTooLarge, walkTree, type TreeEntry } from '../agent-user/agent-tree.js';
import { sha256Of } from './home.js';
import { moveIntoHome } from '../agent-user/home-fs.js';
import type { ImportEntry } from './api.js';

const FILES_MAX = 20_000;
const BYTES_MAX = 64 * 1024 * 1024;
const NOTE_MAX = 1024 * 1024;
const TEXT_BUDGET = 40 * 1024 * 1024;

export interface OldFolder {
  path: string;
  project: string;
  removable: boolean;
}

export interface OldFile {
  path: string;
  size: number;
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
  const project = projectOf(home);
  if (custom !== null) return { path: custom, project, removable: false };
  return { path: join(claude, 'projects', project, 'memory'), project, removable: true };
}

export class TooLarge extends Error {}

export interface Walk {
  files: OldFile[];
  links: number;
  entries: TreeEntry[];
}

function listed(folder: string): TreeEntry[] {
  try {
    return walkTree(folder, FILES_MAX) ?? [];
  } catch (err) {
    if (err instanceof TreeTooLarge || err instanceof TreeRefused) throw new TooLarge(err.message);
    throw err;
  }
}

export function walkOld(folder: string): Walk {
  const entries = listed(folder);
  const files = entries.filter((entry) => entry.kind === 'file').map(({ path, size }) => ({ path, size }));
  if (files.reduce((sum, file) => sum + file.size, 0) > BYTES_MAX) throw new TooLarge('The memory folder holds more than 64 MiB, so it stays where it is.');
  return { files, links: entries.filter((entry) => entry.kind === 'link').length, entries };
}

export function readOld(folder: string, files: readonly OldFile[]): Map<string, Buffer> {
  try {
    return readTree(folder, files, undefined, BYTES_MAX);
  } catch (err) {
    if (err instanceof TreeTooLarge || err instanceof TreeRefused) throw new TooLarge(err.message);
    throw err;
  }
}

export function within(root: string, path: string): string {
  const target = resolve(root, ...path.split('/'));
  if (!safeRelative(path) || !target.startsWith(`${resolve(root)}${sep}`)) throw new TooLarge('Metro will not write a path outside its own folder, so the memory folder stays where it is.');
  return target;
}

const backupFile = (backup: string, path: string): string => within(backup, path);

function placeBackup(backup: string, path: string, bytes: Buffer): void {
  const file = backupFile(backup, path);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, bytes, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export interface Snapshot {
  walk: Walk;
  hashes: Map<string, string>;
}

export function snapshotOld(folder: string, backup: string): Snapshot {
  const walk = walkOld(folder);
  const bytes = readOld(folder, walk.files);
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  chmodSync(backup, 0o700);
  const hashes = new Map<string, string>();
  for (const [path, content] of bytes) {
    placeBackup(backup, path, content);
    hashes.set(path, sha256Of(content));
  }
  return { walk: { ...walk, files: walk.files.filter((file) => bytes.has(file.path)) }, hashes };
}

export function backupBytes(backup: string, path: string): Buffer | null {
  try {
    const file = backupFile(backup, path);
    return lstatSync(file).isFile() ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

function walkBackupInto(dir: string, prefix: string, out: OldFile[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) walkBackupInto(join(dir, entry.name), `${path}/`, out);
    else if (entry.isFile()) out.push({ path, size: lstatSync(join(dir, entry.name)).size });
  }
}

export function walkBackup(backup: string): OldFile[] {
  const files: OldFile[] = [];
  if (existsSync(backup)) walkBackupInto(backup, '', files);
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

export function putAway(folder: string, entries: readonly TreeEntry[], target: string): number {
  const moves = entries.map((entry) => [within(folder, entry.path), within(target, entry.path)] as const);
  for (const [from, to] of moves) moveIntoHome(from, to);
  return moves.length;
}

export function removeAsides(backup: string): number {
  const parent = dirname(backup);
  const prefix = `${basename(backup)}-`;
  const asides = existsSync(parent) ? readdirSync(parent).filter((name) => name.startsWith(prefix)) : [];
  for (const name of asides) rmSync(join(parent, name), { recursive: true, force: true });
  return asides.length;
}
