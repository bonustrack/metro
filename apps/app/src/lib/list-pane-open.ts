import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from '@metro-labs/client/platform';

const KEY = 'metro.pane.list.closed';
const listeners = new Set<() => void>();
let open: boolean | null = null;

const isOpen = (): boolean => {
  open ??= readItem(KEY) !== 'closed';
  return open;
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function toggleListPane(): void {
  open = !isOpen();
  writeItem(KEY, open ? null : 'closed');
  for (const listener of listeners) listener();
}

export const useListPaneOpen = (): boolean => useSyncExternalStore(subscribe, isOpen, isOpen);
