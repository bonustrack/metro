import { type ReactNode } from 'react';
import { latestLine } from '@metro-labs/client/api/latest-usage';
import { diskLabel, systemLabel, uptimeLabel, type Machine } from '@metro-labs/client/api/machine';
import { type BoxServer } from '@metro-labs/client/api/servers';
import { whenLabel } from '@metro-labs/client/api/when';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ServerAwsSection } from '../ServerAws.js';
import { ServerResources } from '../ServerResources.js';
import { ServerSizeSection } from '../ServerSize.js';
import { ServerStorageSection } from '../ServerStorage.js';
import { Fact, FactSkeleton } from './rows.js';
import { useCurrentServer } from './SettingsHome.js';
import { queryError, useClaudeSessionQuery, useLatestUsageQuery, useMachineQuery, useServerStatus } from '../../lib/queries.js';
import { healthValue } from '../../lib/settings-values.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';

const HEALTH = { label: 'Health', title: 'Right now' } as const;
const FACTS = { address: 'Web address', name: 'Name', uptime: 'Running for', disk: 'Disk', owner: 'Owner' } as const;
const PENDING = { health: 59, address: 257, name: 115, uptime: 40, disk: 306, owner: 79 } as const;

interface Loading {
  data: unknown;
  error: Error | null;
}

const pending = (query: Loading): boolean => query.data === undefined && query.error === null;

function healthKnown(state: string | undefined, session: Loading, latest: Loading): boolean {
  if (state === undefined) return false;
  return state !== 'live' || (!pending(session) && !pending(latest));
}

function ownerLabel(owner: string | null): string {
  if (owner === null) return 'Not set';
  const account = activeAccount();
  if (account?.organization === owner) return account.organizationName ?? owner;
  return owner;
}

function HealthValueSkeleton(): ReactNode {
  return <SkeletonText size="md" width={PENDING.health} />;
}

function Health({ server }: { server: BoxServer }): ReactNode {
  const status = useServerStatus(server.host);
  const session = useClaudeSessionQuery();
  const latest = useLatestUsageQuery();
  const usage = latest.data?.[server.id];
  const state = status.data?.state;
  const health = healthValue({ state, running: session.data?.running, disk: usage?.disk ?? null });
  const known = healthKnown(state, session, latest);
  return (
    <Group label={HEALTH.label}>
      <Item title={HEALTH.title} subtitle={usage === undefined ? undefined : latestLine(usage)} subtitlePending={pending(latest)} value={known ? health.text : undefined} valueTone={health.tone} trailing={known ? undefined : <HealthValueSkeleton />} />
    </Group>
  );
}

function MachineSkeleton(): ReactNode {
  return (
    <>
      <FactSkeleton label={FACTS.address} value={PENDING.address} long link />
      <FactSkeleton label={FACTS.name} value={PENDING.name} />
      <FactSkeleton label={FACTS.uptime} value={PENDING.uptime} />
      <FactSkeleton label={FACTS.disk} value={PENDING.disk} long />
      <FactSkeleton label={FACTS.owner} value={PENDING.owner} />
    </>
  );
}

function MachineGroup({ machine, error, retry }: { machine: Machine | undefined; error: Error | null; retry: () => unknown }): ReactNode {
  if (machine === undefined)
    return (
      <Group label="Machine">
        {error === null ? (
          <Skeleton>
            <MachineSkeleton />
          </Skeleton>
        ) : (
          <ErrorState title="Could not read this server" text={queryError(error, 'The agent did not answer.')} onRetry={retry} />
        )}
      </Group>
    );
  const disk = machine.disk === null ? null : diskLabel(machine.disk);
  return (
    <Group label="Machine">
      <Fact label={FACTS.address} value={machine.publicUrl ?? 'Not online yet'} url={machine.publicUrl ?? undefined} />
      <Fact label={FACTS.name} value={machine.hostname} />
      <Fact label={FACTS.uptime} value={uptimeLabel(machine.uptimeSeconds)} />
      {disk === null ? null : <Fact label={FACTS.disk} value={disk.text} tone={disk.full ? 'danger' : undefined} />}
      <Fact label={FACTS.owner} value={ownerLabel(machine.owner)} />
    </Group>
  );
}

function Details({ machine, server }: { machine: Machine | undefined; server: BoxServer }): ReactNode {
  return (
    <Group label="Details">
      <Fact label="Agent id" value={server.id} copy />
      <Fact label="Added" value={server.addedAt === '' ? 'Unknown' : whenLabel(server.addedAt)} />
      {machine === undefined ? null : (
        <>
          <Fact label="System" value={systemLabel(machine)} />
          <Fact label="Bun" value={machine.bun ?? 'Unknown'} />
          <Fact label="Local address" value={`http://127.0.0.1:${String(machine.port)}`} />
          <Fact label="Metro files" value={machine.agentsDir} copy />
          <Fact label="Metro program" value={machine.runtimeStore ?? 'Run from source'} />
          <Fact label="Claude Code files" value={machine.claudeDir} copy />
        </>
      )}
    </Group>
  );
}

function HealthSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Group label={HEALTH.label}>
        <Item title={HEALTH.title} subtitlePending trailing={<HealthValueSkeleton />} />
      </Group>
    </Skeleton>
  );
}

export function ServerDetails(): ReactNode {
  const { server } = useCurrentServer();
  const machine = useMachineQuery();
  const technical = useTechnicalDetails();
  useDocumentTitle('Server');
  if (server === undefined) return <HealthSkeleton />;
  return (
    <Groups>
      <Health server={server} />
      <ServerResources server={server} />
      <ServerSizeSection serverId={server.id} />
      <ServerStorageSection serverId={server.id} />
      <ServerAwsSection server={server} />
      <MachineGroup machine={machine.data} error={machine.error} retry={machine.refetch} />
      {technical ? <Details machine={machine.data} server={server} /> : null}
    </Groups>
  );
}
