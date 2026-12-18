import { useSyncExternalStore } from 'react';

let kept: string | null = null;
const watchers = new Set<() => void>();

function set(id: string | null): void {
  if (kept === id) return;
  kept = id;
  for (const tell of watchers) tell();
}

function watch(tell: () => void): () => void {
  watchers.add(tell);
  return () => { watchers.delete(tell); };
}

const get = (): string | null => kept;

export const keepUnread = (id: string): void => { set(id); };

export const releaseUnread = (id: string): void => { if (kept === id) set(null); };

export const keptUnread = (id: string): boolean => kept === id;

export const useKeptUnread = (): string | null => useSyncExternalStore(watch, get, get);
