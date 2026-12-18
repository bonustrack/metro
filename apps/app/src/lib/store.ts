import { useSyncExternalStore } from 'react';

interface Store<T> {
  get: () => T;
  set: (next: T) => void;
  use: () => T;
}

export function createStore<T>(load: () => T, save?: (value: T) => void): Store<T> {
  const listeners = new Set<() => void>();
  let kept: { value: T } | null = null;
  const get = (): T => (kept ??= { value: load() }).value;
  const set = (next: T): void => {
    if (next === get()) return;
    kept = { value: next };
    save?.(next);
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return { get, set, use: () => useSyncExternalStore(subscribe, get, get) };
}
