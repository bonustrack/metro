import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { dollarsWords } from '@metro-labs/client/api/gateway-usage';
import { Group } from '../ui/Group.js';
import { RouteLink } from '../RouteLink.js';
import { CallSparkline, CallSparklineSkeleton } from '../activity/CallSparkline.js';
import { Skeleton } from '../ui/Skeleton.js';
import { Figure, FigureSkeleton, SectionLink } from './SectionParts.js';
import { countWords, failedAlarm, percentWords, rangeWords } from '../../lib/call-stats.js';
import { chartTitle, secondsWords, usageMeasure, usageSummary } from '../../lib/gateway-usage.js';
import { useGatewayUsage } from '../../lib/gateway-usage-query.js';

const LABEL = 'Gateway';
const RANGE = '7d';
const FIGURES = { spend: 'Spend, 7 days', calls: 'Model calls', failed: 'Failed', first: 'First token' } as const;
const FIGURES_PENDING = [
  { label: FIGURES.spend, value: 48 },
  { label: FIGURES.calls, value: 44 },
  { label: FIGURES.failed, value: 36 },
  { label: FIGURES.first, value: 52 },
] as const;

const styles = StyleSheet.create({
  week: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 24, paddingVertical: 14 },
});

function ActivityGroup({ href, children }: { href: string; children: ReactNode }): ReactNode {
  return (
    <Group label={LABEL} wide action={<SectionLink to={href} label="Show all" />}>
      {children}
    </Group>
  );
}

function GatewayActivitySkeleton({ href }: { href: string }): ReactNode {
  return (
    <ActivityGroup href={href}>
      <Skeleton>
        <View style={styles.week}>
          {FIGURES_PENDING.map((figure) => (
            <FigureSkeleton key={figure.label} label={figure.label} value={figure.value} />
          ))}
          <Row weight={1} justify="end">
            <CallSparklineSkeleton />
          </Row>
        </View>
      </Skeleton>
    </ActivityGroup>
  );
}

export function GatewayActivity({ agent, href }: { agent: string; href: string }): ReactNode {
  const query = useGatewayUsage({ range: RANGE, agent });
  const usage = query.data;
  if (usage === undefined) return query.error === null ? <GatewayActivitySkeleton href={href} /> : null;
  if (usage === null) return null;
  const { calls, failed, spendMicros, p50FirstTokenMs } = usage.totals;
  if (calls === 0)
    return (
      <Group label={LABEL} note={`No model calls ${rangeWords(RANGE)}.`} wide>
        {null}
      </Group>
    );
  const measure = usageMeasure(usage);
  const values = usage.buckets.map((bucket) => (measure === 'spend' ? bucket.spendMicros : bucket.calls));
  return (
    <ActivityGroup href={href}>
      <RouteLink to={href} label={`${usageSummary(usage)}. Open the gateway usage of this agent.`} style={styles.week}>
        <Figure label={FIGURES.spend} value={dollarsWords(spendMicros)} />
        <Figure label={FIGURES.calls} value={countWords(calls)} />
        <Figure label={FIGURES.failed} value={percentWords(failed, calls)} danger={failedAlarm(failed, calls)} />
        <Figure label={FIGURES.first} value={secondsWords(p50FirstTokenMs)} />
        <Row weight={1} justify="end">
          <CallSparkline values={values} label={`${chartTitle(measure, RANGE)} ${rangeWords(RANGE)}`} />
        </Row>
      </RouteLink>
    </ActivityGroup>
  );
}
