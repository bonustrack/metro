import { type ReactNode } from 'react';
import { latestParts } from '@metro-labs/client/api/latest-usage';
import type { BoxServer, ServerStatus } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { NotShared } from '../people/NotShared.js';
import { TabRoot } from '../shell/TabRoot.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups, Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { SkeletonBlock } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { shortVersion, technicalLine } from '../../lib/agent-line.js';
import { machineAt, machineName, machinesOf, machineState, usedBy } from '../../lib/machines.js';
import { go } from '../../lib/nav.js';
import { queryError, useLatestUsageQuery, useServerStatuses, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const PENDING = { title: 110, subtitle: 150, detail: 330 } as const;
const EMPTY = 'A machine is the server an agent runs on. Add an agent with a server to get one.';

function Mark(): ReactNode {
  const palette = useKitPalette();
  return <Icon name="server" size={ICON_SIZE.lg} color={palette.text} />;
}

function MachineRow({ server, status }: { server: BoxServer; status: ServerStatus | undefined }): ReactNode {
  const usage = useLatestUsageQuery().data?.[server.id];
  const state = machineState(status?.state);
  const version = status?.version;
  const detail = technicalLine([server.host, version === null || version === undefined ? null : shortVersion(version), ...latestParts(usage)]);
  return (
    <Item title={machineName(server)} subtitle={state === null ? undefined : `${state.text} · ${usedBy(server)}`} subtitleTone={state?.tone === 'danger' ? 'danger' : 'secondary'} subtitlePending={state === null}
      detail={detail} leading={<Mark />} href={routeHash(machineAt(server.id))} />
  );
}

function MachineRows({ servers }: { servers: BoxServer[] }): ReactNode {
  const statuses = useServerStatuses(servers.map((server) => server.host));
  return <Rows>{servers.map((server, at) => <MachineRow key={server.id} server={server} status={statuses[at]?.data} />)}</Rows>;
}

function NoMachines(): ReactNode {
  if (activeAccount()?.role !== 'admin') return <NotShared icon="server" />;
  return <StateBlock icon="server" title="No machine yet" text={EMPTY} action={{ label: 'New agent', primary: true, onPress: () => { go({ kind: 'launch' }); } }} />;
}

function Body(): ReactNode {
  const { data, error, isPending, refetch } = useServersQuery();
  if (isPending) return <RowsSkeleton rows={3} title={PENDING.title} subtitle={PENDING.subtitle} detail={PENDING.detail} leading={<SkeletonBlock width={ICON_SIZE.lg} height={ICON_SIZE.lg} radius={4} />} />;
  if (error !== null) return <ErrorState title="Could not list the machines" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  const machines = machinesOf(data);
  if (machines.length === 0) return <NoMachines />;
  return (
    <Groups>
      <MachineRows servers={machines} />
    </Groups>
  );
}

export function MachineList(): ReactNode {
  useDocumentTitle('Machines');
  return (
    <TabRoot title="Machines">
      <Body />
    </TabRoot>
  );
}
