import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { DEFAULT_STATS_RANGE, type StatsRange } from '@metro-labs/client/api/connector-stats';
import { dollarsWords, OTHER_CONNECTIONS, type ConnectionUsage, type ModelUsage } from '@metro-labs/client/api/gateway-usage';
import { routeHash } from '@metro-labs/client/route';
import { CallChart, type ChartUnits } from '../activity/CallChart.js';
import { CallLegend } from '../activity/CallLegend.js';
import { CallTiles } from '../activity/CallTiles.js';
import { RangeTitle } from '../activity/RangeTitle.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { countWords, rangeWords } from '../../lib/call-stats.js';
import { callWords, chartTitle, connectionName, usageMeasure, usageSeries, usageSummary, usageTiles } from '../../lib/gateway-usage.js';
import { useGatewayUsage } from '../../lib/gateway-usage-query.js';
import { useSeriesColors } from '../../lib/theme.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const styles = StyleSheet.create({ dim: { opacity: 0.5 } });

export const USAGE_NOTE = 'What every agent and access key spent on models through gateway.metro.box. Never what was asked or answered.';

const SPEND_UNITS: ChartUnits = { value: dollarsWords, total: dollarsWords };
const CALL_UNITS: ChartUnits = { value: countWords, total: callWords };

function Chart({ usage }: { usage: ModelUsage }): ReactNode {
  const palette = useKitPalette();
  const measure = usageMeasure(usage);
  const series = usageSeries(usage, measure, { slots: useSeriesColors(), other: palette.sub });
  return (
    <Column gap={12}>
      <Text size="xs" color="secondary">
        {chartTitle(measure, usage.range)}
      </Text>
      <CallChart series={series} times={usage.buckets.map((bucket) => bucket.at)} bucketMs={usage.bucketMs} range={usage.range} summary={usageSummary(usage)} units={measure === 'spend' ? SPEND_UNITS : CALL_UNITS} />
      <CallLegend series={series} />
    </Column>
  );
}

const accountHref = (row: ConnectionUsage): string | undefined =>
  row.connection === '' || row.connection === OTHER_CONNECTIONS || row.label === null ? undefined : routeHash({ kind: 'org-model', id: row.connection });

function ByAccount({ usage }: { usage: ModelUsage }): ReactNode {
  return (
    <Group label="By account" wide>
      {usage.connections.map((row) => (
        <Item key={row.connection} title={connectionName(row)} href={accountHref(row)} chevron={accountHref(row) !== undefined}
          subtitle={`${callWords(row.calls)} · ${countWords(row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens)} tokens in, ${countWords(row.outputTokens)} out${row.unpriced > 0 ? ' · not all priced' : ''}`}
          value={dollarsWords(row.spendMicros)} />
      ))}
    </Group>
  );
}

function ByAgent({ usage }: { usage: ModelUsage }): ReactNode {
  if (usage.agents.length === 0) return null;
  return (
    <Group label="By agent" wide>
      {usage.agents.map((row) => (
        <Item key={row.agent} title={row.name ?? 'Removed agent'} subtitle={callWords(row.calls)} value={dollarsWords(row.spendMicros)} chevron={false} />
      ))}
    </Group>
  );
}

interface Scope {
  agent: string | null;
  connection: string | null;
}

function Top({ usage }: { usage: ModelUsage }): ReactNode {
  if (usage.totals.calls === 0)
    return (
      <Text size="md" color="secondary">
        {`No model calls through gateway.metro.box ${rangeWords(usage.range)}.`}
      </Text>
    );
  return (
    <Column gap={32}>
      <CallTiles tiles={usageTiles(usage.totals, usage.range)} />
      <Chart usage={usage} />
    </Column>
  );
}

function Breakdown({ usage, scope, dim }: { usage: ModelUsage | undefined; scope: Scope; dim: boolean }): ReactNode {
  if (usage === undefined || usage.totals.calls === 0 || (scope.connection !== null && (scope.agent !== null || usage.agents.length === 0))) return null;
  return (
    <View style={dim ? styles.dim : undefined}>
      <Column gap={32}>
        {scope.connection === null ? <ByAccount usage={usage} /> : null}
        {scope.agent === null ? <ByAgent usage={usage} /> : null}
      </Column>
    </View>
  );
}

interface GatewayUsageProps {
  agent: string | null;
  connection?: string | null;
  label?: string;
  after?: ReactNode;
}

export function GatewayUsage({ agent, connection = null, label = 'Usage', after }: GatewayUsageProps): ReactNode {
  const [range, setRange] = useState<StatsRange>(DEFAULT_STATS_RANGE);
  const query = useGatewayUsage({ range, agent, connection });
  const usage = query.data;
  if (gatewayRefused(query.error)) return <GatewayNotShared />;
  if (usage === null || (usage === undefined && query.error !== null)) return after ?? null;
  return (
    <Column gap={32}>
      <Column gap={16}>
        <RangeTitle label={label} range={range} onRange={setRange} />
        {usage === undefined ? (
          <RowsSkeleton rows={3} leading={false} />
        ) : (
          <View style={query.isPlaceholderData ? styles.dim : undefined}>
            <Top usage={usage} />
          </View>
        )}
      </Column>
      {after}
      <Breakdown usage={usage} scope={{ agent, connection }} dim={query.isPlaceholderData} />
    </Column>
  );
}
