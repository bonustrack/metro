import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { StatsRange } from '@metro-labs/client/api/connector-stats';
import type { DayUses, UsageDays } from '@metro-labs/client/api/skill-usage';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { Choice } from '../Choice.js';
import { CallChart, type ChartUnits } from '../activity/CallChart.js';
import { GroupTitle } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { countWords, type StackSeries } from '../../lib/call-stats.js';
import { useIsNarrow } from '../../lib/media.js';
import { agentName, choiceOfDays, DAY_BUCKET_MS, DAY_CHOICES, dayTimes, daysOfChoice, daysWords, usesWords } from '../../lib/skill-usage.js';
import { useSeriesColors } from '../../lib/theme.js';

const DAY_AXIS: StatsRange = '30d';

const USE_UNITS: ChartUnits = { value: countWords, total: usesWords };

const styles = StyleSheet.create({ dim: { opacity: 0.5 } });

export function UsesChart({ perDay, total, days }: { perDay: DayUses[]; total: number; days: UsageDays }): ReactNode {
  const palette = useKitPalette();
  const colors = useSeriesColors();
  const series: StackSeries[] = [{ key: 'uses', label: 'Uses', url: null, color: colors[0] ?? palette.link, values: perDay.map((row) => row.uses), tip: false }];
  return (
    <Column gap={12}>
      <Text size="xs" color="secondary">
        Uses per day
      </Text>
      <CallChart series={series} times={dayTimes(perDay)} bucketMs={DAY_BUCKET_MS} range={DAY_AXIS} summary={`${usesWords(total)} ${daysWords(days)}`} units={USE_UNITS} />
    </Column>
  );
}

export function UsageTitle({ label, days, onDays }: { label: string; days: UsageDays; onDays: (days: UsageDays) => void }): ReactNode {
  const narrow = useIsNarrow();
  const choice = <Choice label="Time range" value={choiceOfDays(days)} options={DAY_CHOICES} onChange={(value) => { onDays(daysOfChoice(value)); }} />;
  return (
    <>
      <GroupTitle label={label} action={narrow ? undefined : choice} />
      {narrow ? choice : null}
    </>
  );
}

export function Dimmed({ dim, children }: { dim: boolean; children: ReactNode }): ReactNode {
  return <View style={dim ? styles.dim : undefined}>{children}</View>;
}

interface AgentUsesProps {
  agent: { id: string; name: string | null };
  servers: readonly Server[] | undefined;
  subtitle: string;
  value: string;
}

export function AgentUsesRow({ agent, servers, subtitle, value }: AgentUsesProps): ReactNode {
  const server = servers?.find((one) => one.id === agent.id);
  const name = server === undefined ? agentName(agent.name) : serverLabel(server);
  return (
    <Item title={name} subtitle={subtitle} value={value} leading={<AgentAvatar seed={server?.host ?? agent.id} src={server?.avatar ?? null} size={AVATAR_SIZE.row} />}
      href={server === undefined ? undefined : routeHash({ kind: 'skills', project: server.id })} chevron={server !== undefined} />
  );
}
