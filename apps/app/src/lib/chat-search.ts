import { activeAccount, subscribeAccountScope } from '@metro-labs/client/auth/account';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { createStore } from './store.js';

const KEY = 'metro.chats.search';

const search = createStore(
  () => readItem(KEY) ?? '',
  (kept) => {
    writeItem(KEY, kept === '' ? null : kept);
  },
);

function owner(): string | null {
  const account = activeAccount();
  return account === null ? null : `${account.user.id} ${account.organization ?? ''} `;
}

subscribeAccountScope(() => {
  if (activeAccount() === null) search.set('');
});

export function setChatSearch(query: string): void {
  const mine = owner();
  search.set(mine === null || query === '' ? '' : `${mine}${query}`);
}

export function useChatSearch(): string {
  const kept = search.use();
  const mine = owner();
  return mine !== null && kept.startsWith(mine) ? kept.slice(mine.length) : '';
}
