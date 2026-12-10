import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ConnectorStats } from '@metro-labs/client/api/connector-stats';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { bucketWords, callsWords, countWords, type StackSeries } from '../../lib/call-stats.js';

const SWATCH = 10;
const SWATCH_RADIUS = 2;

const styles = StyleSheet.create({
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH_RADIUS },
});

export function Swatch({ color }: { color: string }): ReactNode {
  return <View style={StyleSheet.flatten([styles.swatch, { backgroundColor: color }])} />;
}

function LegendRow({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row gap={16} wrap align="center">
      {children}
    </Row>
  );
}

function LegendEntry({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row gap={6} align="center">
      {children}
    </Row>
  );
}

export function CallLegend({ series }: { series: StackSeries[] }): ReactNode {
  return (
    <LegendRow>
      {series.map((one) => (
        <LegendEntry key={one.key}>
          <Swatch color={one.color} />
          {one.url === null ? null : <ConnectorFavicon name={one.label} url={one.url} size={ICON_SIZE.sm} />}
          <Text size="xs" color="secondary" numberOfLines={1}>
            {one.label}
          </Text>
        </LegendEntry>
      ))}
    </LegendRow>
  );
}

export function CallLegendSkeleton({ widths, favicons = false }: { widths: readonly number[]; favicons?: boolean }): ReactNode {
  return (
    <LegendRow>
      {widths.map((width, at) => (
        <LegendEntry key={`${String(at)}:${String(width)}`}>
          <SkeletonBlock width={SWATCH} height={SWATCH} radius={SWATCH_RADIUS} />
          {favicons ? <ConnectorFaviconSkeleton size={ICON_SIZE.sm} /> : null}
          <SkeletonText size="xs" width={width} />
        </LegendEntry>
      ))}
    </LegendRow>
  );
}

export function CallTable({ stats }: { stats: ConnectorStats }): ReactNode {
  const [open, setOpen] = useState(false);
  const rows = stats.buckets.filter((bucket) => bucket.total > 0).reverse();
  return (
    <Column gap={8} align="start">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => { setOpen((shown) => !shown); }}>
        <Text size="xs" color="secondary">
          {open ? 'Hide the table' : 'Show as a table'}
        </Text>
      </Pressable>
      {open
        ? rows.map((bucket) => (
            <Text key={bucket.at} size="xs" numberOfLines={1}>
              {`${bucketWords(bucket.at, stats.bucketMs)}: ${callsWords(bucket.total)}, ${countWords(bucket.failed)} failed`}
            </Text>
          ))
        : null}
    </Column>
  );
}
