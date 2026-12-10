import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { Choice } from './Choice.js';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonText } from './ui/Skeleton.js';
import { ResourceChart, ResourceChartSkeleton } from './ResourceChart.js';
import { Group } from './ui/Group.js';
import { Block } from './settings/rows.js';
import { queryError, useUsageQuery } from '../lib/queries.js';
import { creditsLabel, healthOf, percentLabel, RESOURCE_RANGES, timeLabel, type ResourceRange, type Series, type UsageCharts } from '@metro-labs/client/api/resources';
import type { BoxServer } from '@metro-labs/client/api/servers';

const WARN = 90;
const CPU = 'CPU';
const CREDITS = 'CPU credits';
const MEMORY = 'Memory';
const DISK = 'Disk';
const HEALTH_PENDING = 217;
const PERCENT_PENDING = 27;
const CREDITS_PENDING = 80;
const CREDITS_TITLE_PENDING = 86;
const TIME_CHAR = 7.8;
const NO_CHARTS_PENDING = ['100%', '100%', '40%'] as const;

function Note({ text, danger = false }: { text: string; danger?: boolean }): ReactNode {
  return (
    <Text size="xs" color={danger ? 'danger' : 'secondary'}>
      {text}
    </Text>
  );
}

const nearlyFull = (series: Series): boolean => (series.points.at(-1)?.value ?? 0) >= WARN;

function ChartsFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={24}>{children}</Column>;
}

function Charts({ usage, range }: { usage: UsageCharts; range: ResourceRange }): ReactNode {
  const health = healthOf(usage, range);
  const common = { range, from: usage.from, to: usage.to, restarts: usage.restarts };
  const chart = (title: string, series: Series, max: number, label: (value: number) => string, danger = false): ReactNode => (
    <ResourceChart {...common} title={title} points={series.points} stepMs={series.stepMs} max={max} label={label} danger={danger} />
  );
  const credits = usage.credits.points;
  return (
    <ChartsFrame>
      <Note text={health.text} danger={health.danger} />
      {chart(CPU, usage.cpu, 100, percentLabel)}
      {credits.length === 0 ? null : chart(CREDITS, usage.credits, Math.max(1, ...credits.map((p) => p.value)), creditsLabel)}
      {chart(MEMORY, usage.memory, 100, percentLabel, nearlyFull(usage.memory))}
      {chart(DISK, usage.disk, 100, percentLabel, nearlyFull(usage.disk))}
      {usage.restarts.length === 0 ? null : <Note text="Dashed lines are restarts: red for the server, grey for Metro. Point at one for the time." />}
      {usage.note === null ? null : <Note text={usage.note} />}
    </ChartsFrame>
  );
}

function ChartsSkeleton({ range }: { range: ResourceRange }): ReactNode {
  const time = Math.round(timeLabel(Date.now(), range).length * TIME_CHAR);
  return (
    <Skeleton>
      <ChartsFrame>
        <SkeletonText size="xs" width={HEALTH_PENDING} />
        <ResourceChartSkeleton title={CPU} reading={PERCENT_PENDING} time={time} />
        <ResourceChartSkeleton title={CREDITS_TITLE_PENDING} reading={CREDITS_PENDING} time={time} />
        <ResourceChartSkeleton title={MEMORY} reading={PERCENT_PENDING} time={time} />
        <ResourceChartSkeleton title={DISK} reading={PERCENT_PENDING} time={time} />
      </ChartsFrame>
    </Skeleton>
  );
}

function NoChartsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <SkeletonText size="xs" width={NO_CHARTS_PENDING} />
    </Skeleton>
  );
}

export function ServerResources({ server }: { server: Pick<BoxServer, 'id' | 'instanceId'> }): ReactNode {
  const [range, setRange] = useState<ResourceRange>('1h');
  const query = useUsageQuery(server.id, range);
  const data = query.data;
  if (data === null) return null;
  const charted = data === undefined ? server.instanceId !== null : data.available;
  const pending = charted ? <ChartsSkeleton range={range} /> : <NoChartsSkeleton />;
  const body =
    data === undefined ? (
      query.error === null ? pending : <ErrorState title="Could not read the usage of this server" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />
    ) : data.available ? (
      <Charts usage={data} range={range} />
    ) : (
      <Note text={data.reason} />
    );
  const choice = charted ? <Choice label="Time range" value={range} options={RESOURCE_RANGES} onChange={setRange} /> : undefined;
  return (
    <Group label="Usage" action={choice}>
      <Block>{body}</Block>
    </Group>
  );
}
