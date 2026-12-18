import { type ReactNode } from 'react';
import { type BoxServer } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { machineAt, machineName } from '../../lib/machines.js';
import { diskShare } from '../../lib/glance.js';
import { useClaudeSessionQuery, useMachineQuery, useServerStatus } from '../../lib/queries.js';
import { healthValue, type Shown } from '../../lib/settings-values.js';

export const MACHINE_HINT = 'Health, files and restart';
export const HEALTH_PENDING = 56;

const settled = (query: { data: unknown; error: unknown }): boolean => query.data !== undefined || query.error !== null;

function useHealth(server: BoxServer): Shown | undefined {
  const state = useServerStatus(server.host).data?.state;
  const session = useClaudeSessionQuery();
  const machine = useMachineQuery();
  const known = state !== undefined && (state !== 'live' || (settled(session) && settled(machine)));
  return known ? healthValue({ state, running: session.data?.running, disk: diskShare(machine.data) }) : undefined;
}

export function MachineGroup({ server }: { server: BoxServer }): ReactNode {
  const health = useHealth(server);
  if (!server.machine) return null;
  const pending = health === undefined ? <SkeletonText size="md" width={HEALTH_PENDING} /> : undefined;
  return (
    <Group label="Machine">
      <Item title={machineName(server)} subtitle={MACHINE_HINT} value={health?.text} valueTone={health?.tone} trailing={pending} chevron href={routeHash(machineAt(server.id))} />
    </Group>
  );
}
