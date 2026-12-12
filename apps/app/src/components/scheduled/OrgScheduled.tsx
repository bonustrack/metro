import { type ReactNode } from 'react';
import { useQueries, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { boxesOf, serverLabel, type BoxServer, type ServerStatus } from '@metro-labs/client/api/servers';
import { fetchSchedules, type Schedules } from '@metro-labs/client/api/schedules';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { TabRoot } from '../shell/TabRoot.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, GroupSkeleton } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { MEMORY_JOB, RoutineRow } from '../tools/Routines.js';
import { queryError, useServersQuery, useServerStatuses } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const GROUPS_PENDING = [{ label: 64, rows: 2 }, { label: 48, rows: 1 }] as const;
const ROW_PENDING = { title: 129, subtitle: 119, value: 51 } as const;

const schedulesOptions = (base: string, enabled: boolean): UseQueryOptions<Schedules, Error, Schedules, string[]> => ({
  queryKey: ['schedules', base],
  queryFn: () => fetchSchedules(base),
  enabled,
  staleTime: 15_000,
  retry: false,
});

const DOWN: Record<string, string> = {
  stopped: 'The server is stopped',
  updating: 'The server is updating',
};

function RowSkeleton(): ReactNode {
  return (
    <Skeleton>
      <ItemSkeleton title={ROW_PENDING.title} subtitle={ROW_PENDING.subtitle} value={ROW_PENDING.value} chevron />
    </Skeleton>
  );
}

function Routines({ server, schedules }: { server: BoxServer; schedules: Schedules }): ReactNode {
  const jobs = schedules.jobs.filter((job) => job.name !== MEMORY_JOB);
  if (jobs.length === 0) return <Item title="No routine yet" subtitle={`Ask ${serverLabel(server)} in a chat to add one.`} />;
  return jobs.map((job) => <RoutineRow key={job.id} job={job} project={server.id} agentUser={schedules.agentUser ?? 'agent'} />);
}

function AgentBody({ server, status, read }: { server: BoxServer; status: UseQueryResult<ServerStatus>; read: UseQueryResult<Schedules> }): ReactNode {
  if (status.data === undefined && status.error === null) return <RowSkeleton />;
  const state = status.data?.state ?? 'offline';
  if (state !== 'live') return <Item title={DOWN[state] ?? 'The server is not answering'} subtitle="Its routines show here once it runs again." />;
  if (read.data === undefined && read.error !== null)
    return <ErrorState title="Could not read the routines" text={queryError(read.error, 'The agent did not answer.')} onRetry={read.refetch} />;
  if (read.data === undefined) return <RowSkeleton />;
  return <Routines server={server} schedules={read.data} />;
}

function AgentGroups({ boxes }: { boxes: BoxServer[] }): ReactNode {
  const statuses = useServerStatuses(boxes.map((box) => box.host));
  const reads = useQueries({ queries: boxes.map((box, i) => schedulesOptions(baseFromSegment(box.host), statuses[i]?.data?.state === 'live')) });
  return (
    <Column gap={24}>
      {boxes.map((box, i) => {
        const status = statuses[i];
        const read = reads[i];
        if (status === undefined || read === undefined) return null;
        return (
          <Group key={box.id} label={serverLabel(box)}>
            <AgentBody server={box} status={status} read={read} />
          </Group>
        );
      })}
    </Column>
  );
}

function PageSkeleton(): ReactNode {
  return (
    <Column gap={24}>
      {GROUPS_PENDING.map((group) => (
        <GroupSkeleton key={group.label} label={group.label}>
          <RowsSkeleton rows={group.rows} title={ROW_PENDING.title} subtitle={ROW_PENDING.subtitle} value={ROW_PENDING.value} chevron />
        </GroupSkeleton>
      ))}
    </Column>
  );
}

function Body(): ReactNode {
  const servers = useServersQuery();
  if (servers.data === undefined && servers.error !== null)
    return <ErrorState title="Could not load the agents" text={queryError(servers.error, 'metro.box did not answer.')} onRetry={servers.refetch} />;
  if (servers.data === undefined) return <PageSkeleton />;
  const boxes = boxesOf(servers.data);
  if (boxes.length === 0) return <StateBlock icon="clock" title="No routine yet" text="Routines run on an agent's server. Add an agent with a server, then ask it in a chat." />;
  return <AgentGroups boxes={boxes} />;
}

export function OrgScheduled(): ReactNode {
  useDocumentTitle('Scheduled');
  return (
    <TabRoot title="Scheduled">
      <Body />
    </TabRoot>
  );
}
