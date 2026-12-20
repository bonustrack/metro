import { expect, test } from 'bun:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { QueryClient } from '@tanstack/react-query';
import { AuthError } from '@metro-labs/client/api/client';
import { useAppQueryClient } from '../src/lib/queries.ts';

function mountRoot(onAuthError: () => void): QueryClient {
  const held: QueryClient[] = [];
  function Root(): ReactNode {
    held.push(useAppQueryClient(onAuthError));
    return null;
  }
  renderToStaticMarkup(createElement(Root));
  const client = held[0];
  if (client === undefined) throw new Error('the root did not render');
  return client;
}

test('a root remounted by the browser (a typed address, Back past a reload) keeps the query cache, so an open chat is read as changes only', async () => {
  const locked: string[] = [];
  const chat = ['org', 'org_01STAGELABS0', 'chat', 'chat_000001'];
  const first = mountRoot(() => locked.push('first mount'));
  first.setQueryData(chat, { rev: 'rev-1', base: 'base-1' });
  const second = mountRoot(() => locked.push('second mount'));
  expect(second).toBe(first);
  expect(second.getQueryData<{ rev: string; base: string }>(chat)).toEqual({ rev: 'rev-1', base: 'base-1' });
  await second.fetchQuery({ queryKey: ['org', 'org_01STAGELABS0', 'expired'], retry: false, queryFn: () => Promise.reject(new AuthError('expired')) }).catch(() => undefined);
  expect(locked).toEqual(['second mount']);
});
