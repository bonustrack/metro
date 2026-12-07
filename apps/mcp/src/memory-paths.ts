import { isMemoryPath, MEMORY_PATH_HELP } from '@metro-labs/core/memory-path';
import type { ConnectorPolicy } from '@metro-labs/http/connector-policy';
import { cut } from './memory-text.js';

export const MEMORY_ROOT = '/memories';
const PREFIX = `${MEMORY_ROOT}/`;
const COLLECTIONS = 'collections';
export const COLLECTIONS_ROOT = `${PREFIX}${COLLECTIONS}`;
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

export interface Collection {
  id: string;
  name: string;
  slug: string;
  description: string;
  policy: ConnectorPolicy;
}

export type Located = { where: 'own'; target: MemoryTarget } | { where: 'collections' } | { where: 'store'; store: Collection; target: MemoryTarget };

export class MemoryRefusal extends Error {}

export const storeRoot = (store: Pick<Collection, 'slug'>): string => `${COLLECTIONS_ROOT}/${store.slug}`;

export const shownIn = (root: string, path: string): string => (path === '' ? root : `${root}/${path}`);

const notMemoryPath = (raw: string): MemoryRefusal => new MemoryRefusal(`Error: ${cut(raw, SHOWN_MAX)} is not a memory path. Paths start with ${PREFIX}. ${MEMORY_PATH_HELP}`);

export const inCollections = (path: string): boolean => path === COLLECTIONS || path.startsWith(`${COLLECTIONS}/`);

const notAStore = (slug: string): MemoryRefusal =>
  new MemoryRefusal(`Error: ${cut(`${COLLECTIONS_ROOT}/${slug}`, SHOWN_MAX)} is not a collection of this agent. view ${COLLECTIONS_ROOT} lists the collections it has; an admin gives collections to agents on metro.box.`);

function inner(rel: string, trailing: boolean, root: string, raw: string): MemoryTarget {
  if (rel === '') return { kind: 'folder', path: '', shown: root };
  if (!trailing && isMemoryPath(rel)) return { kind: 'note', path: rel, shown: shownIn(root, rel) };
  if (isMemoryPath(`${rel}/${COLLECTIONS}.md`)) return { kind: 'folder', path: rel, shown: shownIn(root, rel) };
  throw notMemoryPath(raw);
}

function inStore(rest: string, trailing: boolean, stores: readonly Collection[], raw: string): Located {
  const at = rest.indexOf('/');
  const slug = at === -1 ? rest : rest.slice(0, at);
  const store = stores.find((candidate) => candidate.slug === slug);
  if (store === undefined) throw notAStore(slug);
  return { where: 'store', store, target: inner(at === -1 ? '' : rest.slice(at + 1), trailing, storeRoot(store), raw) };
}

function below(raw: string, stores: readonly Collection[]): Located {
  const trailing = raw.endsWith('/');
  const rel = trailing ? raw.slice(PREFIX.length, -1) : raw.slice(PREFIX.length);
  if (rel === COLLECTIONS) return { where: 'collections' };
  if (rel.startsWith(`${COLLECTIONS}/`)) return inStore(rel.slice(COLLECTIONS.length + 1), trailing, stores, raw);
  const target = inner(rel, trailing, MEMORY_ROOT, raw);
  if (target.path === '') throw notMemoryPath(raw);
  return { where: 'own', target };
}

export function locate(raw: unknown, stores: readonly Collection[], field = 'path'): Located {
  if (typeof raw !== 'string' || raw === '') throw new MemoryRefusal(`Error: ${field} must be a path in ${MEMORY_ROOT}, like ${PREFIX}MEMORY.md.`);
  if (raw === MEMORY_ROOT || raw === PREFIX) return { where: 'own', target: { kind: 'folder', path: '', shown: MEMORY_ROOT } };
  if (!raw.startsWith(PREFIX)) throw notMemoryPath(raw);
  return below(raw, stores);
}

export const inFolder = (path: string, folder: string): boolean => folder === '' || path.startsWith(`${folder}/`);
