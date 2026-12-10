import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import { OWN_ACCESS } from '@metro-labs/client/api/connector-activity';
import type { Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { SectionLink } from '../home/SectionParts.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Skeleton } from '../ui/Skeleton.js';
import { ActivityRow, ActivityRowSkeletons, useCallerFaces } from './ActivityRow.js';
import { useFreshIds, useLatestActivity, type CallFilter } from '../../lib/activity-feed.js';
import { emptyCalls } from '../../lib/call-stats.js';
import { useMembers } from '../../lib/members.js';
import { queryError } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useNow } from '../../lib/use-now.js';

const LABEL = 'Live activity';
const ROWS_PENDING = 10;

function LatestSkeleton({ technical, all }: { technical: boolean; all: ReactNode }): ReactNode {
  return (
    <Group label={LABEL} wide action={all}>
      <Skeleton>
        <ActivityRowSkeletons rows={ROWS_PENDING} technical={technical} />
      </Skeleton>
    </Group>
  );
}

export function LatestCalls({ filter, servers }: { filter: CallFilter; servers: Server[] }): ReactNode {
  const latest = useLatestActivity(filter);
  const members = useMembers();
  const now = useNow();
  const technical = useTechnicalDetails();
  const calls = latest.data ?? [];
  const loaded = latest.data !== undefined;
  const fresh = useFreshIds(calls, loaded);
  const faceOf = useCallerFaces(servers, members);
  const all = <SectionLink to={routeHash(filter.agent === null || filter.agent === OWN_ACCESS ? { kind: 'activity' } : { kind: 'activity', agent: filter.agent })} label="Show all" />;
  if (!loaded && latest.error !== null)
    return (
      <Group label={LABEL} wide>
        <ErrorState title="Could not read the activity" text={queryError(latest.error, 'Metro did not answer.')} onRetry={latest.refetch} />
      </Group>
    );
  if (!loaded || members === null) return <LatestSkeleton technical={technical} all={all} />;
  if (calls.length === 0)
    return (
      <Group label={LABEL} wide>
        <Text size="md" color="secondary">
          {emptyCalls(filter.connector, filter.agent)}
        </Text>
      </Group>
    );
  return (
    <Group label={LABEL} wide action={all}>
      {calls.map((call) => (
        <ActivityRow key={call.id} call={call} face={faceOf(call)} now={now} technical={technical} fresh={fresh.has(call.id)} />
      ))}
    </Group>
  );
}
