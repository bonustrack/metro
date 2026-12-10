import { type ReactNode } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { isFilterable, type StatsConnector } from '@metro-labs/client/api/connector-stats';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { Icon } from '../Icon.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { Swatch } from './CallLegend.js';
import { callsWords, connectorName, failedAlarm, percentWords } from '../../lib/call-stats.js';
import { shapeColor } from '../../lib/theme.js';

const ROWS_PENDING = [
  { title: 72, subtitle: 60, value: 76 },
  { title: 96, subtitle: 66, value: 64 },
  { title: 56, subtitle: 60, value: 70 },
] as const;

interface BreakdownProps {
  connectors: StatsConnector[];
  colors: Map<string, string> | null;
  picked: StatsConnector | null;
  onPick: (connector: StatsConnector | null) => void;
}

function LeadingFrame({ swatch, favicon }: { swatch: ReactNode; favicon: ReactNode }): ReactNode {
  return (
    <Row gap={10} align="center">
      {swatch}
      {favicon}
    </Row>
  );
}

function Leading({ connector, color }: { connector: StatsConnector; color: string | undefined }): ReactNode {
  const name = connectorName(connector);
  return <LeadingFrame swatch={color === undefined ? null : <Swatch color={color} />} favicon={<ConnectorFavicon name={name} url={connector.url ?? ''} size={ICON_SIZE.lg} />} />;
}

function ConnectorRow({ connector, color, picked, onPick }: { connector: StatsConnector; color: string | undefined; picked: boolean; onPick: BreakdownProps['onPick'] }): ReactNode {
  const palette = useKitPalette();
  const name = connectorName(connector);
  const failed = `${percentWords(connector.failed, connector.total)} failed`;
  const press = isFilterable(connector) ? () => { onPick(picked ? null : connector); } : undefined;
  return (
    <Item
      title={name}
      subtitle={picked ? `${failed}. Showing only this connector.` : failed}
      subtitleTone={failedAlarm(connector.failed, connector.total) ? 'danger' : 'secondary'}
      leading={<Leading connector={connector} color={color} />}
      value={callsWords(connector.total)}
      trailing={picked ? <Icon name="close" size={ICON_SIZE.md} color={palette.sub} /> : undefined}
      chevron={false}
      onPress={press}
      label={picked ? `${name}: show every connector` : `${name}: show only this connector`}
    />
  );
}

function BreakdownGroup({ children }: { children: ReactNode }): ReactNode {
  return (
    <Group label="By connector" wide>
      {children}
    </Group>
  );
}

export function ConnectorBreakdown({ connectors, colors, picked, onPick }: BreakdownProps): ReactNode {
  if (connectors.length === 0) return null;
  return (
    <BreakdownGroup>
      {connectors.map((connector) => (
        <ConnectorRow key={connector.key} connector={connector} color={colors?.get(connector.key)} picked={picked?.key === connector.key} onPick={onPick} />
      ))}
    </BreakdownGroup>
  );
}

export function ConnectorBreakdownSkeleton({ swatches }: { swatches: boolean }): ReactNode {
  const fill = shapeColor(useKitPalette());
  const leading = <LeadingFrame swatch={swatches ? <Swatch color={fill} /> : null} favicon={<ConnectorFaviconSkeleton size={ICON_SIZE.lg} />} />;
  return (
    <BreakdownGroup>
      <Skeleton>
        {ROWS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={row.value} leading={leading} />)}
      </Skeleton>
    </BreakdownGroup>
  );
}
