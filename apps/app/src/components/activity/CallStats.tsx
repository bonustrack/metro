import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { DEFAULT_STATS_RANGE, type ConnectorStats, type StatsConnector, type StatsRange } from '@metro-labs/client/api/connector-stats';
import { Choice } from '../Choice.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { CallChart } from './CallChart.js';
import { CallLegend, CallTable } from './CallLegend.js';
import { CallTiles } from './CallTiles.js';
import { ConnectorBreakdown } from './ConnectorBreakdown.js';
import { RangeTitle } from './RangeTitle.js';
import { callsWords, percentWords, perWords, rangeWords, stackSeries, statTiles, type ChartMode, type StackSeries } from '../../lib/call-stats.js';
import { useConnectorOrder, useConnectorStats } from '../../lib/call-stats-query.js';
import { useSeriesColors } from '../../lib/theme.js';

const MODES: { value: ChartMode; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'connector', label: 'By connector' },
];

const styles = StyleSheet.create({ dim: { opacity: 0.5 } });

interface CallStatsProps {
  agent: string | null;
  picked?: StatsConnector | null;
  onPick?: (connector: StatsConnector | null) => void;
}

function useSeries(stats: ConnectorStats, mode: ChartMode): StackSeries[] {
  const palette = useKitPalette();
  const order = useConnectorOrder();
  const colors = useSeriesColors();
  return stackSeries(stats, mode, { slots: colors, other: palette.sub, calls: colors[0] ?? palette.link, failed: palette.danger }, order);
}

function Chart({ stats, mode, onMode }: { stats: ConnectorStats; mode: ChartMode; onMode: (mode: ChartMode) => void }): ReactNode {
  const series = useSeries(stats, mode);
  const summary = `${callsWords(stats.totals.total)} ${rangeWords(stats.range)}, ${percentWords(stats.totals.failed, stats.totals.total)} failed`;
  return (
    <Column gap={12}>
      <Row justify="spaceBetween" align="center" gap={12} wrap>
        <Text size="xs" color="secondary">
          {perWords(stats.range)}
        </Text>
        <Choice label="Chart" value={mode} options={MODES} onChange={onMode} />
      </Row>
      <CallChart series={series} times={stats.buckets.map((bucket) => bucket.at)} bucketMs={stats.bucketMs} range={stats.range} summary={summary} />
      <CallLegend series={series} />
      <CallTable stats={stats} />
    </Column>
  );
}

function Body({ stats, picked, onPick }: { stats: ConnectorStats; picked: StatsConnector | null; onPick: CallStatsProps['onPick'] }): ReactNode {
  const [mode, setMode] = useState<ChartMode>('all');
  const series = useSeries(stats, 'connector');
  if (stats.totals.total === 0)
    return (
      <Text size="md" color="secondary">
        {`No ${picked === null ? 'connector calls' : 'calls to this connector'} ${rangeWords(stats.range)}.`}
      </Text>
    );
  const colors = mode === 'connector' ? new Map(series.map((one) => [one.key, one.color])) : null;
  return (
    <Column gap={32}>
      <CallTiles tiles={statTiles(stats.totals, stats.range)} />
      <Chart stats={stats} mode={mode} onMode={setMode} />
      {onPick === undefined ? null : <ConnectorBreakdown connectors={stats.connectors} colors={colors} picked={picked} onPick={onPick} />}
    </Column>
  );
}

export function CallStats({ agent, picked = null, onPick }: CallStatsProps): ReactNode {
  const [range, setRange] = useState<StatsRange>(DEFAULT_STATS_RANGE);
  const query = useConnectorStats({ range, agent, connector: picked?.key ?? null });
  const stats = query.data;
  if (stats === null || (stats === undefined && query.error !== null)) return null;
  return (
    <Column gap={16}>
      <RangeTitle label="Connector calls" range={range} onRange={setRange} />
      {stats === undefined ? (
        <RowsSkeleton rows={3} leading={false} />
      ) : (
        <View style={query.isPlaceholderData ? styles.dim : undefined}>
          <Body stats={stats} picked={picked} onPick={onPick} />
        </View>
      )}
    </Column>
  );
}
