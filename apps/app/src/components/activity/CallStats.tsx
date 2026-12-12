import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { DEFAULT_STATS_RANGE, type ConnectorStats, type StatsConnector, type StatsRange, type StatsTotals } from '@metro-labs/client/api/connector-stats';
import { Choice } from '../Choice.js';
import { Skeleton } from '../ui/Skeleton.js';
import { CallChart, CallChartSkeleton } from './CallChart.js';
import { CallLegend, CallLegendSkeleton, CallTable } from './CallLegend.js';
import { CallTiles, CallTilesSkeleton } from './CallTiles.js';
import { ConnectorBreakdown, ConnectorBreakdownSkeleton } from './ConnectorBreakdown.js';
import { RangeTitle } from './RangeTitle.js';
import { callsWords, percentWords, perWords, rangeWords, stackSeries, statTiles, type ChartMode, type StackSeries } from '../../lib/call-stats.js';
import { useConnectorOrder, useConnectorStats } from '../../lib/call-stats-query.js';
import { useSeriesColors } from '../../lib/theme.js';

const MODES: { value: ChartMode; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'connector', label: 'By connector' },
];

const LEGEND_PENDING = [72, 56, 88];

const SOME_CALLS: StatsTotals = { total: 1, ok: 0, failed: 1, blocked: 1, denied: 1, waiting: 1, p50Ms: 1, p95Ms: 1 };

const styles = StyleSheet.create({ dim: { opacity: 0.5 } });

const noCalls = (range: StatsRange): ConnectorStats => ({
  range,
  bucketMs: 0,
  buckets: [],
  connectors: [],
  totals: { total: 0, ok: 0, failed: 0, blocked: 0, denied: 0, waiting: 0, p50Ms: null, p95Ms: null },
});

interface CallStatsProps {
  agent: string | null;
  picked?: StatsConnector | null;
  onPick?: (connector: StatsConnector | null) => void;
}

interface ModeProps {
  mode: ChartMode;
  onMode: (mode: ChartMode) => void;
}

function useSeries(stats: ConnectorStats, mode: ChartMode): StackSeries[] {
  const palette = useKitPalette();
  const order = useConnectorOrder();
  const colors = useSeriesColors();
  return stackSeries(stats, mode, { slots: colors, other: palette.sub, calls: colors[0] ?? palette.link, failed: palette.danger }, order);
}

function StatsFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={20}>{children}</Column>;
}

function ChartFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={8}>{children}</Column>;
}

function ChartHeader({ range, mode, onMode }: ModeProps & { range: StatsRange }): ReactNode {
  return (
    <Row justify="spaceBetween" align="center" gap={12} wrap>
      <Text size="xs" color="secondary">
        {perWords(range)}
      </Text>
      <Choice label="Chart" size="sm" value={mode} options={MODES} onChange={onMode} />
    </Row>
  );
}

function Chart({ stats, mode, onMode }: ModeProps & { stats: ConnectorStats }): ReactNode {
  const series = useSeries(stats, mode);
  const summary = `${callsWords(stats.totals.total)} ${rangeWords(stats.range)}, ${percentWords(stats.totals.failed, stats.totals.total)} failed`;
  return (
    <ChartFrame>
      <ChartHeader range={stats.range} mode={mode} onMode={onMode} />
      <CallChart series={series} times={stats.buckets.map((bucket) => bucket.at)} bucketMs={stats.bucketMs} range={stats.range} summary={summary} />
      <CallLegend series={series} />
      <CallTable stats={stats} />
    </ChartFrame>
  );
}

function Body({ stats, picked, onPick, mode, onMode }: ModeProps & { stats: ConnectorStats; picked: StatsConnector | null; onPick: CallStatsProps['onPick'] }): ReactNode {
  const series = useSeries(stats, 'connector');
  if (stats.totals.total === 0)
    return (
      <Text size="md" color="secondary">
        {`No ${picked === null ? 'connector calls' : 'calls to this connector'} ${rangeWords(stats.range)}.`}
      </Text>
    );
  const colors = mode === 'connector' ? new Map(series.map((one) => [one.key, one.color])) : null;
  return (
    <StatsFrame>
      <CallTiles tiles={statTiles(stats.totals, stats.range)} />
      <Chart stats={stats} mode={mode} onMode={onMode} />
      {onPick === undefined ? null : <ConnectorBreakdown connectors={stats.connectors} colors={colors} picked={picked} onPick={onPick} />}
    </StatsFrame>
  );
}

function pendingTiles(range: StatsRange, totals: StatsTotals): { labels: string[]; details: (string | undefined)[] } {
  const tiles = statTiles(totals, range);
  const some = statTiles(SOME_CALLS, range);
  return { labels: tiles.map((tile) => tile.label), details: tiles.map((tile, index) => (tile.detail === some[index]?.detail ? tile.detail : undefined)) };
}

function LegendPending({ series }: { series: StackSeries[] }): ReactNode {
  if (series.length > 0) return <CallLegend series={series} />;
  return (
    <Skeleton>
      <CallLegendSkeleton widths={LEGEND_PENDING} favicons />
    </Skeleton>
  );
}

function StatsSkeleton({ range, mode, onMode, breakdown }: ModeProps & { range: StatsRange; breakdown: boolean }): ReactNode {
  const empty = noCalls(range);
  const series = useSeries(empty, mode);
  return (
    <StatsFrame>
      <Skeleton>
        <CallTilesSkeleton {...pendingTiles(range, empty.totals)} />
      </Skeleton>
      <ChartFrame>
        <ChartHeader range={range} mode={mode} onMode={onMode} />
        <Skeleton>
          <CallChartSkeleton />
        </Skeleton>
        <LegendPending series={series} />
        <CallTable stats={empty} />
      </ChartFrame>
      {breakdown ? <ConnectorBreakdownSkeleton swatches={mode === 'connector'} /> : null}
    </StatsFrame>
  );
}

export function CallStats({ agent, picked = null, onPick }: CallStatsProps): ReactNode {
  const [range, setRange] = useState<StatsRange>(DEFAULT_STATS_RANGE);
  const [mode, setMode] = useState<ChartMode>('all');
  const query = useConnectorStats({ range, agent, connector: picked?.key ?? null });
  const stats = query.data;
  if (stats === null || (stats === undefined && query.error !== null)) return null;
  return (
    <Column gap={16}>
      <RangeTitle label="Connector calls" range={range} onRange={setRange} />
      {stats === undefined ? (
        <StatsSkeleton range={range} mode={mode} onMode={setMode} breakdown={onPick !== undefined} />
      ) : (
        <View style={query.isPlaceholderData ? styles.dim : undefined}>
          <Body stats={stats} picked={picked} onPick={onPick} mode={mode} onMode={setMode} />
        </View>
      )}
    </Column>
  );
}
