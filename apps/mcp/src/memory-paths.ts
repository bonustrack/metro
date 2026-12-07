import { isMemoryPath, MEMORY_PATH_HELP } from '@metro-labs/core/memory-path';
import type { ConnectorPolicy } from '@metro-labs/http/connector-policy';
import { cut } from './memory-text.js';

export const MEMORY_ROOT = '/memories';
const PREFIX = `${MEMORY_ROOT}/`;
const SHARED = 'shared';
export const SHARED_ROOT = `${PREFIX}${SHARED}`;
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

export interface SharedStore {
  id: string;
  name: string;
  slug: string;
  description: string;
  policy: ConnectorPolicy;
}

export type Located = { where: 'own'; target: MemoryTarget } | { where: 'shared' } | { where: 'store'; store: SharedStore; target: MemoryTarget };

export class MemoryRefusal extends Error {}

export const storeRoot = (store: Pick<SharedStore, 'slug'>): string => `${SHARED_ROOT}/${store.slug}`;

export const shownIn = (root: string, path: string): string => (path === '' ? root : `${root}/${path}`);

const notMemoryPath = (raw: string): MemoryRefusal => new MemoryRefusal(`Error: ${cut(raw, SHOWN_MAX)} is not a memory path. Paths start with ${PREFIX}. ${MEMORY_PATH_HELP}`);

export const isShared = (path: string): boolean => path === SHARED || path.startsWith(`${SHARED}/`);

const notAStore = (slug: string): MemoryRefusal =>
  new MemoryRefusal(`Error: ${cut(`${SHARED_ROOT}/${slug}`, SHOWN_MAX)} is not a shared store of this agent. view ${SHARED_ROOT} lists the stores it has; an admin gives stores to agents on metro.box.`);

function inner(rel: string, trailing: boolean, root: string, raw: string): MemoryTarget {
  if (rel === '') return { kind: 'folder', path: '', shown: root };
  if (!trailing && isMemoryPath(rel)) return { kind: 'note', path: rel, shown: shownIn(root, rel) };
  if (isMemoryPath(`${rel}/${SHARED}.md`)) return { kind: 'folder', path: rel, shown: shownIn(root, rel) };
  throw notMemoryPath(raw);
}

function inStore(rest: string, trailing: boolean, stores: readonly SharedStore[], raw: string): Located {
  const at = rest.indexOf('/');
  const slug = at === -1 ? rest : rest.slice(0, at);
  const store = stores.find((candidate) => candidate.slug === slug);
  if (store === undefined) throw notAStore(slug);
  return { where: 'store', store, target: inner(at === -1 ? '' : rest.slice(at + 1), trailing, storeRoot(store), raw) };
}

function below(raw: string, stores: readonly SharedStore[]): Located {
  const trailing = raw.endsWith('/');
  const rel = trailing ? raw.slice(PREFIX.length, -1) : raw.slice(PREFIX.length);
  if (rel === SHARED) return { where: 'shared' };
  if (rel.startsWith(`${SHARED}/`)) return inStore(rel.slice(SHARED.length + 1), trailing, stores, raw);
  const target = inner(rel, trailing, MEMORY_ROOT, raw);
  if (target.path === '') throw notMemoryPath(raw);
  return { where: 'own', target };
}

export function locate(raw: unknown, stores: readonly SharedStore[], field = 'path'): Located {
  if (typeof raw !== 'string' || raw === '') throw new MemoryRefusal(`Error: ${field} must be a path in ${MEMORY_ROOT}, like ${PREFIX}MEMORY.md.`);
  if (raw === MEMORY_ROOT || raw === PREFIX) return { where: 'own', target: { kind: 'folder', path: '', shown: MEMORY_ROOT } };
  if (!raw.startsWith(PREFIX)) throw notMemoryPath(raw);
  return below(raw, stores);
}

export const inFolder = (path: string, folder: string): boolean => folder === '' || path.startsWith(`${folder}/`);
