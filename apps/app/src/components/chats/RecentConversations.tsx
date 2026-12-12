import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ClaudeSession } from '@metro-labs/client/api/claude';
import { whenLabel } from '@metro-labs/client/api/when';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { queryError } from '../../lib/queries.js';
import { useHomeProject } from '../../lib/agent-hooks.js';
import { useSessionList } from '../../lib/session-source.js';

const SHOWN = 5;
const POLL_MS = 30_000;
const LABEL = 'Recent conversations';
const MARK = ICON_SIZE.lg;
const ROWS_PENDING = [
  { title: 216, value: 53 },
  { title: 168, value: 76 },
] as const;

export const sessionTitle = (session: ClaudeSession): string => (session.title !== '' && session.title !== session.id ? session.title : 'Conversation');

const newest = (sessions: ClaudeSession[]): ClaudeSession[] => [...sessions].sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '')).slice(0, SHOWN);

function ShowAll({ project }: { project: string }): ReactNode {
  return (
    <RouteLink to={routeHash({ kind: 'sessions', project, claudeProject: null, id: null })} label="Show all conversations">
      <Text size="xs">Show all</Text>
    </RouteLink>
  );
}

function RecentGroup({ project, children }: { project: string; children: ReactNode }): ReactNode {
  return (
    <Group label={LABEL} action={<ShowAll project={project} />}>
      {children}
    </Group>
  );
}

function RecentSkeleton({ project }: { project: string }): ReactNode {
  return (
    <RecentGroup project={project}>
      <Skeleton>
        {ROWS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} value={row.value} leading={<SkeletonBlock width={MARK} height={MARK} radius={MARK / 4} />} />)}
      </Skeleton>
    </RecentGroup>
  );
}

function Recent({ project, claudeProject }: { project: string; claudeProject: string }): ReactNode {
  const palette = useKitPalette();
  const { source, data, error, refetch } = useSessionList(claudeProject, POLL_MS);
  if (source === 'admins') return null;
  if (data === undefined && error !== null)
    return (
      <Group label={LABEL}>
        <ErrorState title="Could not list the conversations" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />
      </Group>
    );
  if (data === undefined) return <RecentSkeleton project={project} />;
  if (data.length === 0)
    return (
      <Group label={LABEL} note="No conversation yet.">
        {null}
      </Group>
    );
  return (
    <RecentGroup project={project}>
      {newest(data).map((session) => (
        <Item
          key={session.id}
          title={sessionTitle(session)}
          leading={<Icon name="chat" size={MARK} color={palette.text} />}
          value={session.lastAt === null ? undefined : whenLabel(session.lastAt)}
          href={routeHash({ kind: 'sessions', project, claudeProject, id: session.id })}
          chevron={false}
        />
      ))}
    </RecentGroup>
  );
}

export function RecentConversations({ project }: { project: string }): ReactNode {
  const home = useHomeProject();
  if (home.failed === true) return null;
  if (home.loading) return <RecentSkeleton project={project} />;
  if (home.project === null) return null;
  return <Recent project={project} claudeProject={home.project} />;
}
