import { useSyncExternalStore } from 'react';

export const SAFETY_POLL_MS = 60_000;

let live = false;
const listeners = new Set<() => void>();

export function setLive(next: boolean): void {
  if (live === next) return;
  live = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const current = (): boolean => live;

export const useLive = (): boolean => useSyncExternalStore(subscribe, current, current);

export const useLivePoll = (every: number): number => (useLive() ? Math.max(every, SAFETY_POLL_MS) : every);
