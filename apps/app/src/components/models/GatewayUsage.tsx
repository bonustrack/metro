import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { DEFAULT_STATS_RANGE, type StatsRange } from '@metro-labs/client/api/connector-stats';
import { dollarsWords, OTHER_CONNECTIONS, type ConnectionUsage, type ModelUsage, type UsageTotals } from '@metro-labs/client/api/gateway-usage';
import { routeHash } from '@metro-labs/client/route';
import { CallChart, CallChartSkeleton, type ChartUnits } from '../activity/CallChart.js';
import { CallLegend, CallLegendSkeleton } from '../activity/CallLegend.js';
import { CallTiles, CallTilesSkeleton } from '../activity/CallTiles.js';
import { RangeTitle } from '../activity/RangeTitle.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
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

const NO_TOTALS: UsageTotals = { calls: 0, ok: 0, failed: 0, limited: 0, spendMicros: 0, unpriced: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, p50FirstTokenMs: null, p95FirstTokenMs: null };
const SAMPLE_TOTALS: UsageTotals = {
  calls: 2_000, ok: 1_800, failed: 200, limited: 200, spendMicros: 10_000_000, unpriced: 2_000,
  inputTokens: 100_000_000, outputTokens: 1_000_000, cacheReadTokens: 10_000_000, cacheWriteTokens: 0, p50FirstTokenMs: 800, p95FirstTokenMs: 9_000,
};
const CHART_TITLE_PENDING = 114;
const LEGEND_PENDING = [72, 64];
const ACCOUNTS_PENDING = [
  { title: 84, subtitle: 248, value: 48 },
  { title: 72, subtitle: 216, value: 40 },
] as const;
const AGENTS_PENDING = [
  { title: 40, subtitle: 64, value: 44 },
  { title: 36, subtitle: 56, value: 36 },
  { title: 44, subtitle: 60, value: 40 },
] as const;

const idle = (): void => undefined;

interface Scope {
  agent: string | null;
  connection: string | null;
  accounts?: boolean;
}

const breaksDown = (scope: Scope): boolean => scope.connection === null || scope.agent === null;

function TopFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={20}>{children}</Column>;
}

function ChartFrame({ title, children }: { title: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Column gap={8}>
      {title}
      {children}
    </Column>
  );
}

function Chart({ usage }: { usage: ModelUsage }): ReactNode {
  const palette = useKitPalette();
  const measure = usageMeasure(usage);
  const series = usageSeries(usage, measure, { slots: useSeriesColors(), other: palette.sub });
  return (
    <ChartFrame title={<Text size="xs" color="secondary">{chartTitle(measure, usage.range)}</Text>}>
      <CallChart series={series} times={usage.buckets.map((bucket) => bucket.at)} bucketMs={usage.bucketMs} range={usage.range} summary={usageSummary(usage)} units={measure === 'spend' ? SPEND_UNITS : CALL_UNITS} />
      <CallLegend series={series} />
    </ChartFrame>
  );
}

function pendingTiles(range: StatsRange): { labels: string[]; details: (string | undefined)[]; samples: (string | undefined)[] } {
  const none = usageTiles(NO_TOTALS, range);
  const some = usageTiles(SAMPLE_TOTALS, range);
  const fixed = (index: number): boolean => none[index]?.detail === some[index]?.detail;
  return {
    labels: none.map((tile) => tile.label),
    details: none.map((tile, index) => (fixed(index) ? tile.detail : undefined)),
    samples: some.map((tile, index) => (fixed(index) ? undefined : tile.detail)),
  };
}

function TopSkeleton({ scope, range }: { scope: Scope; range: StatsRange }): ReactNode {
  return (
    <TopFrame>
      <CallTilesSkeleton {...pendingTiles(range)} />
      <ChartFrame title={<SkeletonText size="xs" width={CHART_TITLE_PENDING} />}>
        <CallChartSkeleton />
        <CallLegendSkeleton widths={LEGEND_PENDING.slice(0, scope.connection === null ? 2 : 1)} />
      </ChartFrame>
    </TopFrame>
  );
}

const accountHref = (row: ConnectionUsage): string | undefined =>
  row.connection === '' || row.connection === OTHER_CONNECTIONS || row.label === null ? undefined : routeHash({ kind: 'org-model', id: row.connection });

function ByAccountGroup({ children }: { children: ReactNode }): ReactNode {
  return (
    <Group label="By account" wide>
      {children}
    </Group>
  );
}

function ByAgentGroup({ children }: { children: ReactNode }): ReactNode {
  return (
    <Group label="By agent" wide>
      {children}
    </Group>
  );
}

function ByAccount({ usage }: { usage: ModelUsage }): ReactNode {
  return (
    <ByAccountGroup>
      {usage.connections.map((row) => (
        <Item key={row.connection} title={connectionName(row)} href={accountHref(row)} chevron={accountHref(row) !== undefined}
          subtitle={`${callWords(row.calls)} · ${countWords(row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens)} tokens in, ${countWords(row.outputTokens)} out${row.unpriced > 0 ? ' · not all priced' : ''}`}
          value={dollarsWords(row.spendMicros)} />
      ))}
    </ByAccountGroup>
  );
}

function ByAgent({ usage }: { usage: ModelUsage }): ReactNode {
  if (usage.agents.length === 0) return null;
  return (
    <ByAgentGroup>
      {usage.agents.map((row) => (
        <Item key={row.agent} title={row.name ?? 'Removed agent'} subtitle={callWords(row.calls)} value={dollarsWords(row.spendMicros)} chevron={false} />
      ))}
    </ByAgentGroup>
  );
}

function Dimmed({ dim, children }: { dim: boolean; children: ReactNode }): ReactNode {
  return <View style={dim ? styles.dim : undefined}>{children}</View>;
}

function Top({ usage }: { usage: ModelUsage }): ReactNode {
  if (usage.totals.calls === 0)
    return (
      <Text size="md" color="secondary">
        {`No model calls through gateway.metro.box ${rangeWords(usage.range)}.`}
      </Text>
    );
  return (
    <TopFrame>
      <CallTiles tiles={usageTiles(usage.totals, usage.range)} />
      <Chart usage={usage} />
    </TopFrame>
  );
}

function BreakdownFrame({ dim = false, children }: { dim?: boolean; children: ReactNode }): ReactNode {
  return (
    <Dimmed dim={dim}>
      <Column gap={32}>{children}</Column>
    </Dimmed>
  );
}

function Breakdown({ usage, scope, dim }: { usage: ModelUsage; scope: Scope; dim: boolean }): ReactNode {
  if (usage.totals.calls === 0 || (scope.connection !== null && (scope.agent !== null || usage.agents.length === 0))) return null;
  return (
    <BreakdownFrame dim={dim}>
      {scope.connection === null && !scope.accounts ? <ByAccount usage={usage} /> : null}
      {scope.agent === null ? <ByAgent usage={usage} /> : null}
    </BreakdownFrame>
  );
}

function BreakdownSkeleton({ scope }: { scope: Scope }): ReactNode {
  const accounts = ACCOUNTS_PENDING.slice(0, scope.agent === null ? 2 : 1);
  const agents = AGENTS_PENDING.slice(0, scope.connection === null ? 3 : 2);
  return (
    <BreakdownFrame>
      {scope.connection === null && !scope.accounts ? (
        <ByAccountGroup>
          {accounts.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={row.value} chevron />)}
        </ByAccountGroup>
      ) : null}
      {scope.agent === null ? (
        <ByAgentGroup>
          {agents.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={row.value} />)}
        </ByAgentGroup>
      ) : null}
    </BreakdownFrame>
  );
}

interface FrameProps {
  title: ReactNode;
  top: ReactNode;
  after?: ReactNode;
  breakdown: ReactNode;
}

function UsageFrame({ title, top, after, breakdown }: FrameProps): ReactNode {
  return (
    <Column gap={32}>
      <Column gap={16}>
        {title}
        {top}
      </Column>
      {after}
      {breakdown}
    </Column>
  );
}

function Pending({ scope }: { scope: Scope }): ReactNode {
  if (!breaksDown(scope)) return null;
  return (
    <Skeleton>
      <BreakdownSkeleton scope={scope} />
    </Skeleton>
  );
}

type AccountsOf = (usage: ModelUsage | null | undefined) => ReactNode;

interface GatewayUsageProps {
  agent: string | null;
  connection?: string | null;
  label?: string;
  accounts?: AccountsOf;
}

const accountsAfter = (accounts: AccountsOf | undefined, usage: ModelUsage | undefined, dim: boolean): ReactNode =>
  accounts === undefined ? undefined : <Dimmed dim={dim}>{accounts(usage)}</Dimmed>;

export function GatewayUsage({ agent, connection = null, label = 'Usage', accounts }: GatewayUsageProps): ReactNode {
  const [range, setRange] = useState<StatsRange>(DEFAULT_STATS_RANGE);
  const query = useGatewayUsage({ range, agent, connection });
  const usage = query.data;
  if (gatewayRefused(query.error)) return <GatewayNotShared />;
  if (usage === null || (usage === undefined && query.error !== null)) return accounts?.(null);
  const scope = { agent, connection, accounts: accounts !== undefined };
  const dim = query.isPlaceholderData;
  const title = <RangeTitle label={label} range={range} onRange={setRange} />;
  const after = accountsAfter(accounts, usage, dim);
  if (usage === undefined) return <UsageFrame title={title} after={after} top={<Skeleton><TopSkeleton scope={scope} range={range} /></Skeleton>} breakdown={<Pending scope={scope} />} />;
  return <UsageFrame title={title} after={after} top={<Dimmed dim={dim}><Top usage={usage} /></Dimmed>} breakdown={<Breakdown usage={usage} scope={scope} dim={dim} />} />;
}

export function GatewayUsageSkeleton({ agent, connection = null, label = 'Usage' }: Omit<GatewayUsageProps, 'accounts'>): ReactNode {
  const scope = { agent, connection };
  return (
    <UsageFrame title={<RangeTitle label={label} range={DEFAULT_STATS_RANGE} onRange={idle} disabled />} top={<TopSkeleton scope={scope} range={DEFAULT_STATS_RANGE} />}
      breakdown={breaksDown(scope) ? <BreakdownSkeleton scope={scope} /> : null} />
  );
}
