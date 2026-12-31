import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { RouteLink } from '../RouteLink.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { SideSection } from './ChatSideSection.js';
import { machineAt, machineName, machinesOf, machineState, usageAllowed, usageHigh } from '../../lib/machines.js';
import { useMachineUsage, useServersQuery, useServerStatus } from '../../lib/queries.js';

const ROW = 28;
const GAP = 10;
const LABEL = 64;
const VALUE = 40;
const BAR = 4;

const styles = StyleSheet.create({
  track: { flex: 1, height: BAR, borderRadius: BAR / 2, overflow: 'hidden' },
  fill: { height: BAR, borderRadius: BAR / 2 },
  value: { textAlign: 'right', fontVariant: ['tabular-nums'] },
});

function UsageBar({ label, percent }: { label: string; percent: number | null | undefined }): ReactNode {
  const palette = useKitPalette();
  const known = percent ?? null;
  const high = known !== null && usageHigh(known);
  return (
    <Row align="center" gap={GAP} height={ROW}>
      <Column width={LABEL}><Text size="sm" color="secondary">{label}</Text></Column>
      <View style={[styles.track, { backgroundColor: palette.border }]}>
        <View style={[styles.fill, { width: `${known ?? 0}%`, backgroundColor: high ? palette.danger : palette.link }]} />
      </View>
      <Column width={VALUE} align="end">
        {percent === undefined ? <SkeletonText size="sm" width={28} /> : (
          <Text size="sm" color={high ? 'danger' : undefined} style={styles.value} accessibilityLabel={known === null ? `${label} unknown` : `${label} ${String(known)}% used`}>{known === null ? '–' : `${String(known)}%`}</Text>
        )}
      </Column>
    </Row>
  );
}

function LiveUsage({ host }: { host: string }): ReactNode {
  const { data, error } = useMachineUsage(host);
  const usage = error === null ? data : { cpu: null, memory: null, disk: null };
  return (
    <>
      <UsageBar label="CPU" percent={usage?.cpu} />
      <UsageBar label="Memory" percent={usage?.memory} />
      <UsageBar label="Storage" percent={usage?.disk} />
    </>
  );
}

function MachineBody({ machine }: { machine: BoxServer }): ReactNode {
  const status = useServerStatus(machine.host).data;
  const state = machineState(status?.state);
  const name = machineName(machine);
  return (
    <Column>
      <Row align="center" justify="spaceBetween" gap={GAP} height={ROW}>
        <RouteLink to={routeHash(machineAt(machine.id))} label={`Open the machine ${name}`}>
          <Text size="sm" numberOfLines={1}>{name}</Text>
        </RouteLink>
        {state === null || status?.state === 'live' ? null : <Text size="sm" color={state.tone}>{state.text}</Text>}
      </Row>
      {status !== undefined && usageAllowed(status) ? <LiveUsage host={machine.host} /> : null}
    </Column>
  );
}

export function ChatMachine({ agent }: { agent: string }): ReactNode {
  const machine = machinesOf(useServersQuery().data ?? []).find((server) => server.id === agent);
  if (machine === undefined) return null;
  return (
    <SideSection id="machine" icon="server" label="Machine">
      <MachineBody machine={machine} />
    </SideSection>
  );
}
