import { readItem, writeItem } from '@metro-labs/client/platform';
import { createStore } from './store.js';

export type Scheme = 'light' | 'dark';

const KEY = 'metro.scheme';

const scheme = createStore<Scheme>(
  () => (readItem(KEY) === 'light' ? 'light' : 'dark'),
  (next) => {
    writeItem(KEY, next);
  },
);

export function toggleScheme(): void {
  scheme.set(scheme.get() === 'dark' ? 'light' : 'dark');
}

export const useScheme = scheme.use;
