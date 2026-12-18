import { readItem, writeItem } from '@metro-labs/client/platform';
import { createStore } from './store.js';

const KEY = 'metro.pane.list.closed';

const open = createStore(
  () => readItem(KEY) !== 'closed',
  (next) => {
    writeItem(KEY, next ? null : 'closed');
  },
);

export function toggleListPane(): void {
  open.set(!open.get());
}

export const useListPaneOpen = open.use;
