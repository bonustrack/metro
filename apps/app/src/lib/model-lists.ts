import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import { logError } from './log.js';
import { listQuery } from './model-queries.js';

export interface ListRead {
  data: ModelOption[] | undefined;
  failed: boolean;
  retry: () => void;
}

const readOf = (read: UseQueryResult<ModelOption[]> | undefined): ListRead => ({
  data: read?.data,
  failed: read?.data === undefined && read?.error != null,
  retry: () => {
    read?.refetch().catch(logError('model list'));
  },
});

export function useModelLists(ids: readonly string[]): ReadonlyMap<string, ListRead> {
  const reads = useQueries({ queries: ids.map(listQuery) });
  return new Map(ids.map((id, at) => [id, readOf(reads[at])]));
}
