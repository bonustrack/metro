import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ModelAlert } from '@metro-labs/client/api/agent-alerts';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { useModelAlert } from '../../lib/model-alert-query.js';
import { alertTarget, alertWords } from '../../lib/model-alerts.js';
import { useNow } from '../../lib/use-now.js';

const CLOCK_MS = 30_000;

export function ModelAlertItem({ project, alert }: { project: string; alert: ModelAlert }): ReactNode {
  const palette = useKitPalette();
  const words = alertWords(alert, useNow(CLOCK_MS));
  return <Item leading={<Icon name="route" size={ICON_SIZE.lg} color={palette.danger} />} title={words.title} danger subtitle={words.note} href={routeHash(alertTarget(project))} />;
}

export function ModelAlertGroup({ project, agent }: { project: string; agent: string }): ReactNode {
  const alert = useModelAlert(agent);
  if (alert === null || alert === undefined) return null;
  return (
    <Group label="Needs attention">
      <ModelAlertItem project={project} alert={alert} />
    </Group>
  );
}
