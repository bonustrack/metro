import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { newsOf, type Change } from '@metro-labs/client/api/news';
import { clearAccount } from '@metro-labs/client/auth/account';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { installTestAccount } from '../../../packages/client/test/account-fixture.ts';
import { changeDays, useUnreadNews } from '../src/lib/news.ts';
import { orgKey } from '../src/lib/queries.ts';

const change = (id: number, date = '2026-12-30'): Change => ({ id, date, title: `Change ${id}`, text: 'Details' });
const news = [change(3), change(2), change(1, '2026-12-29')];

test('New keeps the changes since the start of the visit, and All changes includes earlier days', () => {
  const since = 1;
  expect([...changeDays(news, since)]).toEqual([['2026-12-30', news.slice(0, 2)]]);
  expect([...changeDays(news, 0)]).toEqual([['2026-12-30', news.slice(0, 2)], ['2026-12-29', [news[2]]]]);
  expect(changeDays(news, 3).size).toBe(0);
});

test('only readable changes count and only supported Metro destinations become links', () => {
  const valid = { ...change(4), page: 'chat-home' };
  const rows = [change(0), change(1.5), change(3, 'yesterday'), null, valid, { ...news[0], page: 'https://example.com' }];
  expect(newsOf({ news: rows, read: 0 })).toEqual({ news: [valid, news[0]], read: 0 });
  expect(() => newsOf({ news, read: -1 })).toThrow();
  expect(() => newsOf({ news: null, read: 0 })).toThrow();
});

test('the badge clears for the visit, returns after a failed save and counts only later changes after a successful save', async () => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  const account = installTestAccount();
  const client = new QueryClient();
  const key = orgKey('news', account.user.id);
  const badge = (): string => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(useUnreadNews)));
  try {
    expect(badge()).toBe('0');
    client.setQueryData(key, { news, read: 1 });
    expect(badge()).toBe('2');
    const visit = client.getMutationCache().build(client, { mutationKey: key, mutationFn: async (_id: number) => { throw new Error('offline'); } });
    const saving = visit.execute(3);
    expect(badge()).toBe('0');
    await expect(saving).rejects.toThrow('offline');
    expect(badge()).toBe('2');
    client.setQueryData(key, { news, read: 3 });
    expect(badge()).toBe('0');
    client.setQueryData(key, { news: [change(4), ...news], read: 3 });
    expect(badge()).toBe('1');
  } finally {
    client.clear();
    clearAccount();
  }
});
