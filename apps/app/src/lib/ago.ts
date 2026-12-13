import { useSyncExternalStore } from 'react';
import { shortAgo } from './chat-words.js';

const TICK_MS = 1_000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(tick, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || timer === null) return;
    clearInterval(timer);
    timer = null;
  };
}

export function useAgo(at: number): string {
  const read = (): string => shortAgo(at);
  return useSyncExternalStore(subscribe, read, read);
}
