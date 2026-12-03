import { type ComponentProps, type ReactNode } from 'react';
import type { ModelRoute } from '@metro-labs/client/api/model-route';
import type { OrgModels } from '@metro-labs/client/api/org-models';
import { nameIn } from '../AgentModel.js';
import { Item } from '../ui/Item.js';
import { useConnectionModelsQuery } from '../../lib/model-queries.js';
import { routeSummary } from '../../lib/model-words.js';

interface RouteLine {
  text: string;
  pending: boolean;
}

export function useRouteLine(list: OrgModels, route: ModelRoute | null): RouteLine {
  const first = route?.primary;
  const connection = first === undefined || first.model === '' ? undefined : list.connections.find((c) => c.id === first.connection);
  const models = useConnectionModelsQuery(connection);
  if (first === undefined || connection === undefined) return { text: routeSummary(route), pending: false };
  return { text: routeSummary(route, nameIn(models.data, first.model)), pending: models.data === undefined && models.error === null };
}

type RouteItemProps = Omit<ComponentProps<typeof Item>, 'subtitle' | 'subtitlePending'> & { list: OrgModels; route: ModelRoute | null };

export function RouteItem({ list, route, ...item }: RouteItemProps): ReactNode {
  const line = useRouteLine(list, route);
  return <Item {...item} subtitle={line.text} subtitlePending={line.pending} />;
}
