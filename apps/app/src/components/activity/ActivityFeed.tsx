import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Member } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { currentOrganization } from '@metro-labs/client/auth/org-route';
import { Icon } from '../Icon.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Rows } from '../ui/Group.js';
import { Skeleton } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ActivityRow, ActivityRowSkeletons, useCallerFaces } from './ActivityRow.js';
import { useActivityFeed, useFreshIds, type ActivityFeedView, type CallFilter } from '../../lib/activity-feed.js';
import { emptyCalls } from '../../lib/call-stats.js';
import { useMembers } from '../../lib/members.js';
import { scrollPageToTop } from '../../lib/page-scroll.js';
import { useServersQuery } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useNow } from '../../lib/use-now.js';
import { webOnly } from '../../lib/style.js';

const styles = StyleSheet.create({
  notice: { height: 0, alignSelf: 'stretch', zIndex: 3 },
  floating: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', pointerEvents: 'box-none' },
});

const ROWS_PENDING = 10;

const STICKY_NOTICE = webOnly({ position: 'sticky', top: 16 });
const NOTICE = StyleSheet.flatten([styles.notice, STICKY_NOTICE]);

function NewCalls({ count }: { count: number }): ReactNode {
  const palette = useKitPalette();
  if (count === 0) return null;
  const label = count === 1 ? '1 new call' : `${String(count)} new calls`;
  return (
    <View style={NOTICE}>
      <View style={styles.floating}>
        <View>
          <Button size="sm" color="primary" label={label} icon={<Icon name="arrowUp" size={ICON_SIZE.sm} color={palette.bg} />} onPress={scrollPageToTop} />
        </View>
      </View>
    </View>
  );
}

function Earlier({ earlier }: { earlier: ActivityFeedView['earlier'] }): ReactNode {
  return (
    <Column gap={8} align="start" margin={{ top: 16 }}>
      <Button size="md" color="secondary" label="Show earlier" loading={earlier.busy} disabled={earlier.busy} onPress={earlier.load} />
      {earlier.error === null ? null : <Text size="xs" color="danger">{earlier.error}</Text>}
    </Column>
  );
}

interface CallsProps {
  feed: ActivityFeedView;
  servers: Server[];
  members: readonly Member[] | null;
  fixed: boolean;
  empty: string;
}

function Calls({ feed, servers, members, fixed, empty }: CallsProps): ReactNode {
  const now = useNow();
  const technical = useTechnicalDetails();
  const fresh = useFreshIds(feed.calls, feed.loaded);
  const faceOf = useCallerFaces(servers, members);
  if (feed.calls.length === 0)
    return (
      <Text size="md" color="secondary">
        {empty}
      </Text>
    );
  return (
    <Column>
      <Rows>
        {feed.calls.map((call) => (
          <ActivityRow key={call.id} call={call} face={faceOf(call)} now={now} technical={technical} fresh={fresh.has(call.id)} showAgent={!fixed} />
        ))}
      </Rows>
      {feed.complete ? null : <Earlier earlier={feed.earlier} />}
    </Column>
  );
}

function FeedSkeleton({ showAgent }: { showAgent: boolean }): ReactNode {
  const technical = useTechnicalDetails();
  return (
    <Skeleton>
      <Rows>
        <ActivityRowSkeletons rows={ROWS_PENDING} showAgent={showAgent} technical={technical} />
      </Rows>
    </Skeleton>
  );
}

function Feed({ filter, servers, fixed }: { filter: CallFilter; servers: Server[]; fixed: boolean }): ReactNode {
  const feed = useActivityFeed(filter);
  const members = useMembers();
  if (feed.error !== null) return <ErrorState title="Could not read the activity" text={feed.error} onRetry={feed.retry} />;
  if (!feed.loaded || members === null) return <FeedSkeleton showAgent={!fixed} />;
  return (
    <Column>
      <NewCalls count={feed.waiting} />
      <Calls feed={feed} servers={servers} members={members} fixed={fixed} empty={emptyCalls(filter.connector, filter.agent)} />
    </Column>
  );
}

export function ActivityFeed({ agent, connector = null, fixed = false }: { agent: string | null; connector?: string | null; fixed?: boolean }): ReactNode {
  const servers = useServersQuery().data ?? [];
  const filter = { agent, connector };
  return <Feed key={`${currentOrganization() ?? 'none'}:${agent ?? 'all'}:${connector ?? 'all'}`} filter={filter} servers={servers} fixed={fixed} />;
}
