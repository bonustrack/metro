import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from '@metro-labs/client/platform';

export interface PaneWidth {
  get: () => number;
  set: (next: number) => void;
  reset: () => void;
  use: () => number;
}

interface PaneWidthOptions {
  key: string;
  initial: number;
  min: number;
  max: number;
}

export function createPaneWidth({ key, initial, min, max }: PaneWidthOptions): PaneWidth {
  const listeners = new Set<() => void>();
  const clamp = (value: number): number => Math.min(max, Math.max(min, Math.round(value)));
  let width: number | null = null;
  const get = (): number => {
    if (width === null) {
      const kept = Number(readItem(key));
      width = Number.isFinite(kept) && kept > 0 ? clamp(kept) : initial;
    }
    return width;
  };
  const set = (next: number): void => {
    const value = clamp(next);
    if (value === get()) return;
    width = value;
    writeItem(key, String(value));
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return { get, set, reset: () => { set(initial); }, use: () => useSyncExternalStore(subscribe, get, get) };
}

export const listPaneWidth = createPaneWidth({ key: 'metro.pane.list', initial: 320, min: 280, max: 600 });

export const chatSidebarWidth = createPaneWidth({ key: 'metro.pane.chat-side', initial: 260, min: 200, max: 400 });
