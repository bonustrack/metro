import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import { routeHash } from '@metro-labs/client/route';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Group } from '../ui/Group.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { SectionLink, StatusDot, StatusDotSkeleton } from './SectionParts.js';
import { rightNow, sinceLabel, type NowRow } from '../../lib/right-now.js';
import { useNow } from '../../lib/use-now.js';

const CLOCK_MS = 15_000;
const PENDING = { title: 152, subtitle: 76, since: 40 } as const;

function NowItem({ row, now, href }: { row: NowRow; now: number; href?: string }): ReactNode {
  const since = sinceLabel(row.since, now);
  return (
    <Item
      title={row.title}
      subtitle={row.subtitle}
      subtitleTone={row.dot === 'danger' ? 'danger' : 'secondary'}
      leading={<StatusDot tone={row.dot} />}
      href={href}
      trailing={since === null ? undefined : <Text size="xs" color="secondary">{since}</Text>}
      chevron={href !== undefined}
    />
  );
}

function NowGroup({ project, children }: { project: string; children: ReactNode }): ReactNode {
  return (
    <Group label="Right now" wide action={<SectionLink to={routeHash({ kind: 'run', project })} label="Show all" />}>
      {children}
    </Group>
  );
}

export function RightNow({ session, project }: { session: ClaudeSessionStatus; project: string }): ReactNode {
  const now = useNow(CLOCK_MS);
  const view = rightNow(session, now);
  const fix = session.running ? undefined : routeHash({ kind: 'claude', project });
  return (
    <NowGroup project={project}>
      {view.helpers.length === 0 ? <NowItem row={view.main} now={now} href={fix} /> : view.helpers.map((row) => <NowItem key={row.id} row={row} now={now} />)}
    </NowGroup>
  );
}

export function RightNowSkeleton({ project }: { project: string }): ReactNode {
  return (
    <NowGroup project={project}>
      <Skeleton>
        <ItemSkeleton title={PENDING.title} subtitle={PENDING.subtitle} leading={<StatusDotSkeleton />} trailing={<SkeletonText size="xs" width={PENDING.since} />} />
      </Skeleton>
    </NowGroup>
  );
}
