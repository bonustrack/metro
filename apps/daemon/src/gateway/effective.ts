import { log } from '@metro-labs/core/log';
import { setupOf, type Delivered } from '@metro-labs/inference/delivered';
import { primaryRoute, routeModels, runnerModel, type ModelSetup } from '@metro-labs/inference/model-config';
import { deliveredSetup, type OrgModels } from './org-models.js';

export const effectiveSetup = (delivered: Delivered | null = deliveredSetup()): ModelSetup => setupOf(delivered);

export function modelViewText(setup: ModelSetup): string | null {
  const primary = primaryRoute(setup);
  if (primary === null) return null;
  const connections = [{ id: primary.connection.id, provider: primary.connection.provider, model: primary.model }];
  return `${JSON.stringify({ version: 2, route: primary.connection.id, connections, models: routeModels(setup) }, null, 2)}\n`;
}

const heldOf = (setup: ModelSetup): string => JSON.stringify([runnerModel(setup), routeModels(setup)]);

export function watchModelChanges(models: Pick<OrgModels, 'onChange'>, switchModel: (model: string | null, routeModels: string[]) => boolean, setup: () => ModelSetup = effectiveSetup): () => void {
  let last = runnerModel(setup());
  let held = heldOf(setup());
  const changed = (): void => {
    const current = setup();
    const now = runnerModel(current);
    if (heldOf(current) === held) return;
    held = heldOf(current);
    const was = last;
    last = now;
    if (switchModel(now, routeModels(current))) log.info({ was, now }, 'org-models: the model or the route models changed, so the Agent SDK session takes them live, with no restart');
    else log.info({ was, now }, 'org-models: the model or the route models changed while no Agent SDK session listens; its next start loads them');
  };
  return models.onChange(changed);
}
