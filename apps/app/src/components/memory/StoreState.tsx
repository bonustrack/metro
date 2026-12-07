import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { NoteList } from '@metro-labs/client/api/agent-memory';
import { NotFoundError } from '@metro-labs/client/api/client';
import type { MemoryStore } from '@metro-labs/client/api/memory-stores';
import { ErrorState } from '../ui/ErrorState.js';
import { StateBlock } from '../ui/StateBlock.js';
import { storePlace } from '../../lib/memory-place.js';
import { useMemoryStoresQuery, useNoteListQuery } from '../../lib/memory-queries.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

export type StoreState =
  | { kind: 'pending' }
  | { kind: 'gone' }
  | { kind: 'failed'; error: Error; retry: () => Promise<unknown> }
  | { kind: 'ready'; store: MemoryStore; stores: MemoryStore[]; list: NoteList };

type Stores = MemoryStore[] | null | undefined;

const storeIn = (stores: Stores, id: string): MemoryStore | null => stores?.find((row) => row.id === id) ?? null;

const isGone = (stores: Stores, store: MemoryStore | null, listError: Error | null): boolean =>
  stores === null || (stores !== undefined && store === null) || listError instanceof NotFoundError;

const failureOf = (stores: UseQueryResult<Stores>, list: UseQueryResult<NoteList>): Error | null => {
  if (stores.data === undefined) return stores.error;
  return list.data === undefined ? list.error : null;
};

export function useStoreState(id: string): StoreState {
  const stores = useMemoryStoresQuery();
  const store = storeIn(stores.data, id);
  const list = useNoteListQuery(storePlace(id, store?.name ?? ''));
  if (isGone(stores.data, store, list.error)) return { kind: 'gone' };
  const error = failureOf(stores, list);
  if (error !== null) return { kind: 'failed', error, retry: () => Promise.all([stores.refetch(), list.refetch()]) };
  if (store === null || !Array.isArray(stores.data) || list.data === undefined) return { kind: 'pending' };
  return { kind: 'ready', store, stores: stores.data, list: list.data };
}

export function StoreGone(): ReactNode {
  return <StateBlock icon="users" title="This shared memory is gone" text="It is not in this organization any more." action={{ label: 'Back to Memory', onPress: () => { go({ kind: 'org-memory' }); } }} />;
}

export function StoreFailed({ state }: { state: Extract<StoreState, { kind: 'failed' }> }): ReactNode {
  return <ErrorState title="Could not load this shared memory" text={queryError(state.error, 'Metro did not answer.')} onRetry={state.retry} />;
}
