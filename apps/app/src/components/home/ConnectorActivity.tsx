import { type ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { routeHash } from '@metro-labs/client/route';
import { Group } from '../ui/Group.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { RouteLink } from '../RouteLink.js';
import { ActivityRow, ActivityRowSkeletons } from '../activity/ActivityRow.js';
import { CallSparkline, CallSparklineSkeleton } from '../activity/CallSparkline.js';
import { Figure, FigureSkeleton, SectionLink } from './SectionParts.js';
import { LATEST_SHOWN, useFreshIds, useLatestActivity } from '../../lib/activity-feed.js';
import { callsWords, countWords, failedAlarm, percentWords, rangeWords } from '../../lib/call-stats.js';
import { useConnectorStats } from '../../lib/call-stats-query.js';
import { useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useNow } from '../../lib/use-now.js';

const LABEL = 'Connector activity';
const NO_CALLS = 'No connector calls yet.';
const FIGURES = { calls: 'Calls, 7 days', failed: 'Failed' } as const;
const CALLS_PENDING = 44;
const FAILED_PENDING = 36;

const styles = StyleSheet.create({
  week: { flexDirection: 'row', alignItems: 'center', gap: 24, paddingVertical: 14, borderBottomWidth: 1 },
});

function useWeekFrame(): ViewStyle {
  const palette = useKitPalette();
  return StyleSheet.flatten([styles.week, { borderBottomColor: palette.border }]);
}

function WeekSkeleton(): ReactNode {
  return (
    <Skeleton>
      <View style={useWeekFrame()}>
        <FigureSkeleton label={FIGURES.calls} value={CALLS_PENDING} />
        <FigureSkeleton label={FIGURES.failed} value={FAILED_PENDING} />
        <Row weight={1} justify="end">
          <CallSparklineSkeleton />
        </Row>
      </View>
    </Skeleton>
  );
}

function Week({ agent, href }: { agent: string; href: string }): ReactNode {
  const frame = useWeekFrame();
  const query = useConnectorStats({ range: '7d', agent, connector: null });
  const stats = query.data;
  if (stats === undefined) return query.error === null ? <WeekSkeleton /> : null;
  if (stats === null) return null;
  const { total, failed } = stats.totals;
  const failedShare = percentWords(failed, total);
  return (
    <RouteLink to={href} label={`${callsWords(total)} ${rangeWords('7d')}, ${failedShare} failed. Open the connector calls of this agent.`} style={frame}>
      <Figure label={FIGURES.calls} value={countWords(total)} />
      <Figure label={FIGURES.failed} value={failedShare} danger={failedAlarm(failed, total)} />
      <Row weight={1} justify="end">
        <CallSparkline values={stats.buckets.map((bucket) => bucket.total)} label={`Calls per 6 hours ${rangeWords('7d')}`} />
      </Row>
    </RouteLink>
  );
}

function ActivityGroup({ href, children }: { href: string; children: ReactNode }): ReactNode {
  return (
    <Group label={LABEL} wide action={<SectionLink to={href} label="Show all" />}>
      {children}
    </Group>
  );
}

function useHasConnectors(agent: string): boolean | undefined {
  const connectors = useOrgConnectorsQuery().data?.connectors;
  return connectors?.some((connector) => connector.agents.some((row) => row.id === agent));
}

function NoCallsSkeleton(): ReactNode {
  return (
    <Group label={LABEL} note={<SkeletonText size="xs" sample={NO_CALLS} />} wide>
      {null}
    </Group>
  );
}

function ConnectorActivitySkeleton({ href, technical }: { href: string; technical: boolean }): ReactNode {
  return (
    <ActivityGroup href={href}>
      <WeekSkeleton />
      <Skeleton>
        <ActivityRowSkeletons rows={LATEST_SHOWN} showAgent={false} technical={technical} />
      </Skeleton>
    </ActivityGroup>
  );
}

export function ConnectorActivity({ agent }: { agent: string }): ReactNode {
  const query = useLatestActivity({ agent, connector: null });
  const calls = query.data ?? null;
  const now = useNow();
  const technical = useTechnicalDetails();
  const fresh = useFreshIds(calls ?? [], calls !== null);
  const href = routeHash({ kind: 'activity', agent });
  const hasConnectors = useHasConnectors(agent);
  if (query.data === undefined) {
    if (query.error !== null) return null;
    return hasConnectors === false ? <NoCallsSkeleton /> : <ConnectorActivitySkeleton href={href} technical={technical} />;
  }
  if (calls === null) return null;
  if (calls.length === 0)
    return (
      <Group label={LABEL} note={NO_CALLS} wide>
        {null}
      </Group>
    );
  return (
    <ActivityGroup href={href}>
      <Week agent={agent} href={href} />
      {calls.map((call) => (
        <ActivityRow key={call.id} call={call} now={now} technical={technical} fresh={fresh.has(call.id)} showAgent={false} />
      ))}
    </ActivityGroup>
  );
}
