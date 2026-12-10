import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { currentOrganization } from '@metro-labs/client/auth/org-route';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { Wide } from '../ui/Layout.js';
import { SectionHeader } from '../shell/SectionHeader.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ActivityOverview } from './ActivityOverview.js';
import { CONNECTORS_TABS } from '../../lib/section-tabs.js';
import { useDocumentTitle } from '../../lib/title.js';

const FEED_HINT = 'Connector calls from your agents and from people\'s own tools, as they happen.';

const overviewKey = (agent: string | undefined): string => `${currentOrganization() ?? 'none'}:${agent ?? 'all'}`;

export function ActivityPage({ agent }: { agent?: string }): ReactNode {
  useDocumentTitle('Live activity');
  return (
    <Wide gap={24}>
      <SectionHeader section="Connectors" tabs={CONNECTORS_TABS} tab="activity" title="Live activity" subtitle={FEED_HINT} />
      <ActivityOverview key={overviewKey(agent)} agent={agent ?? null} full />
    </Wide>
  );
}

export function ActivityLink(): ReactNode {
  const palette = useKitPalette();
  return (
    <Group>
      <Item title="Live activity" subtitle={FEED_HINT} leading={<Icon name="plug" size={ICON_SIZE.lg} color={palette.text} />} href={routeHash({ kind: 'activity' })} />
    </Group>
  );
}
