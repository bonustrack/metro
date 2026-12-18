import { useSyncExternalStore } from 'react';

export interface RailTipState {
  label: string;
  shortcut?: string;
  x: number;
  y: number;
  beside?: boolean;
  below?: boolean;
}

const EDGE = 8;

export function edgeShift(x: number, width: number, screen: number): number {
  if (width + 2 * EDGE >= screen) return screen / 2 - x;
  const over = x + width / 2 - (screen - EDGE);
  if (over > 0) return -over;
  return Math.max(0, EDGE - (x - width / 2));
}

let current: RailTipState | null = null;
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const read = (): RailTipState | null => current;

export function showRailTip(next: RailTipState): void {
  current = next;
  notify();
}

export function hideRailTip(): void {
  if (current === null) return;
  current = null;
  notify();
}

export const useRailTip = (): RailTipState | null => useSyncExternalStore(subscribe, read, read);
