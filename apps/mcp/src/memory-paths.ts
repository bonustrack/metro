import { isMemoryPath, MEMORY_PATH_HELP } from '@metro-labs/core/memory-path';
import { cut } from './memory-text.js';

export const MEMORY_ROOT = '/memories';
const PREFIX = `${MEMORY_ROOT}/`;
const SHARED = 'shared';
const SHOWN_MAX = 200;

export interface MemoryNotePath {
  kind: 'note';
  path: string;
  shown: string;
}

export interface MemoryFolderPath {
  kind: 'folder';
  path: string;
  shown: string;
}

export type MemoryTarget = MemoryNotePath | MemoryFolderPath;

export class MemoryRefusal extends Error {}

export const shownPath = (path: string): string => (path === '' ? MEMORY_ROOT : `${PREFIX}${path}`);

const notMemoryPath = (raw: string): MemoryRefusal => new MemoryRefusal(`Error: ${cut(raw, SHOWN_MAX)} is not a memory path. Paths start with ${PREFIX}. ${MEMORY_PATH_HELP}`);

export const isShared = (path: string): boolean => path === SHARED || path.startsWith(`${SHARED}/`);

export const SHARED_REFUSAL = `Error: ${PREFIX}${SHARED}/ is kept for memory shared by the organization, which this agent does not have yet. Use another folder.`;

function parsed(raw: string): MemoryTarget {
  if (raw === MEMORY_ROOT || raw === PREFIX) return { kind: 'folder', path: '', shown: MEMORY_ROOT };
  if (!raw.startsWith(PREFIX)) throw notMemoryPath(raw);
  const trailing = raw.endsWith('/');
  const path = trailing ? raw.slice(PREFIX.length, -1) : raw.slice(PREFIX.length);
  if (!trailing && isMemoryPath(path)) return { kind: 'note', path, shown: shownPath(path) };
  if (isMemoryPath(`${path}/${SHARED}.md`)) return { kind: 'folder', path, shown: shownPath(path) };
  throw notMemoryPath(raw);
}

export function targetOf(raw: unknown, field = 'path'): MemoryTarget {
  if (typeof raw !== 'string' || raw === '') throw new MemoryRefusal(`Error: ${field} must be a path in ${MEMORY_ROOT}, like ${PREFIX}MEMORY.md.`);
  const target = parsed(raw);
  if (isShared(target.path)) throw new MemoryRefusal(SHARED_REFUSAL);
  return target;
}

export const inFolder = (path: string, folder: string): boolean => folder === '' || path.startsWith(`${folder}/`);
