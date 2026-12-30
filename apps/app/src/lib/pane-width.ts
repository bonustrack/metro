import { readItem, writeItem } from '@metro-labs/client/platform';
import { createStore } from './store.js';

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
  const clamp = (value: number): number => Math.min(max, Math.max(min, Math.round(value)));
  const width = createStore(
    () => {
      const kept = Number(readItem(key));
      return Number.isFinite(kept) && kept > 0 ? clamp(kept) : initial;
    },
    (value) => {
      writeItem(key, String(value));
    },
  );
  const set = (next: number): void => {
    width.set(clamp(next));
  };
  return { get: width.get, set, reset: () => { set(initial); }, use: width.use };
}

export const listPaneWidth = createPaneWidth({ key: 'metro.pane.list', initial: 320, min: 280, max: 600 });

export const boardPaneWidth = createPaneWidth({ key: 'metro.pane.board', initial: 380, min: 280, max: 600 });

export const chatSidebarWidth = createPaneWidth({ key: 'metro.pane.chat-side', initial: 260, min: 200, max: 400 });
