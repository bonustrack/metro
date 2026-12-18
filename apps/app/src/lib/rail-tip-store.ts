import { createStore } from './store.js';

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

const tip = createStore<RailTipState | null>(() => null);

export function showRailTip(next: RailTipState): void {
  tip.set(next);
}

export function hideRailTip(): void {
  tip.set(null);
}

export const useRailTip = tip.use;
