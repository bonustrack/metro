import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from '@metro-labs/client/platform';

export type Scheme = 'light' | 'dark';

const KEY = 'metro.scheme';

let scheme: Scheme | null = null;
const listeners = new Set<() => void>();

function get(): Scheme {
  scheme ??= readItem(KEY) === 'light' ? 'light' : 'dark';
  return scheme;
}

export function toggleScheme(): void {
  scheme = get() === 'dark' ? 'light' : 'dark';
  writeItem(KEY, scheme);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useScheme = (): Scheme => useSyncExternalStore(subscribe, get, get);
