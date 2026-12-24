import { ApiError } from '@metro-labs/http/api-error';
import { connectionModels } from '@metro-labs/connectors/connection-models';
import type { ListedModel } from '@metro-labs/connectors/model-lists';
import { modelKey, refreshDeps, type Caller, type ModelsDeps } from './deps.js';

export async function listConnectionModels(deps: ModelsDeps, caller: Caller, id: string): Promise<{ models: ListedModel[] }> {
  const key = modelKey(deps);
  const row = await deps.store.find(caller.owner, id);
  if (row === null) throw new ApiError('no such model connection', 404);
  return { models: await connectionModels({ ...refreshDeps(deps, key), lists: deps.lists }, row) };
}
