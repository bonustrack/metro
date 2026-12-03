import { useQueries } from '@tanstack/react-query';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import { listQuery } from './model-queries.js';

export interface ListRead {
  data: ModelOption[] | undefined;
  failed: boolean;
}

export function useModelLists(ids: readonly string[]): ReadonlyMap<string, ListRead> {
  const reads = useQueries({ queries: ids.map(listQuery) });
  return new Map(ids.map((id, at) => [id, { data: reads[at]?.data, failed: reads[at]?.data === undefined && reads[at]?.error != null }]));
}
