import { useEffect } from 'react';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { createStore } from './store.js';

const KEY = 'metro.chats.unread';

const unreadOnly = createStore(
  () => readItem(KEY) === '1',
  (on) => {
    writeItem(KEY, on ? '1' : null);
  },
);

export const setUnreadOnly = unreadOnly.set;

export function useUnreadOnly(anyUnread: boolean): boolean {
  const on = unreadOnly.use();
  useEffect(() => {
    if (on && !anyUnread) unreadOnly.set(false);
  }, [on, anyUnread]);
  return on && anyUnread;
}
