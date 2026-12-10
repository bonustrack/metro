import { type ReactNode, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { Server } from '@metro-labs/client/api/servers';
import type { SkillUsage as Usage, UsageDays } from '@metro-labs/client/api/skill-usage';
import { whenLabel } from '@metro-labs/client/api/when';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Readable } from '../ui/Layout.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { AgentUsesRow, AgentUsesRowSkeleton, Dimmed, UsageTitle, UsesChart, UsesChartSkeleton } from './UsageParts.js';
import { useSkillUsageQuery } from '../../lib/org-skill-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { lastUsedLine, LIST_DAYS, NO_SKILL_USE, recentLine, skillTotalWords, usesWords } from '../../lib/skill-usage.js';

const BY_AGENT = 'By agent';
const LAST_USES = 'Last uses';
const RECENT_NOTE = 'Newest first, the last 50 at most, whatever the range above.';

const TOTAL_PENDING = 282;
const AGENTS_PENDING = [
  { title: 44, subtitle: 111, value: 54 },
  { title: 76, subtitle: 96, value: 45 },
] as const;
const USES_PENDING = [
  { title: 44, subtitle: 320, value: 52 },
  { title: 76, subtitle: 248, value: 60 },
  { title: 30, subtitle: 286, value: 52 },
] as const;

function Overview({ total, chart }: { total: ReactNode; chart: ReactNode }): ReactNode {
  return (
    <Column gap={16}>
      {total}
      {chart}
    </Column>
  );
}

function Body({ usage, servers }: { usage: Usage; servers: readonly Server[] | undefined }): ReactNode {
  if (usage.total === 0 && usage.recent.length === 0)
    return (
      <Text size="md" color="secondary">
        {NO_SKILL_USE}
      </Text>
    );
  return (
    <Groups>
      <Overview total={<Text size="md">{skillTotalWords(usage)}</Text>} chart={usage.total === 0 ? null : <UsesChart perDay={usage.perDay} total={usage.total} days={usage.days} />} />
      {usage.agents.length === 0 ? null : (
        <Group label={BY_AGENT}>
          {usage.agents.map((agent) => (
            <AgentUsesRow key={agent.id} agent={agent} servers={servers} subtitle={lastUsedLine(agent.lastUsedAt)} value={usesWords(agent.uses)} />
          ))}
        </Group>
      )}
      {usage.recent.length === 0 ? null : (
        <Group label={LAST_USES} note={RECENT_NOTE}>
          {usage.recent.map((use) => (
            <AgentUsesRow key={use.id} agent={{ id: use.agent, name: use.agentName }} servers={servers} subtitle={recentLine(use)} value={whenLabel(use.at)} />
          ))}
        </Group>
      )}
    </Groups>
  );
}

function BodySkeleton(): ReactNode {
  return (
    <Skeleton>
      <Groups>
        <Overview total={<SkeletonText size="md" width={TOTAL_PENDING} />} chart={<UsesChartSkeleton />} />
        <Group label={BY_AGENT}>
          {AGENTS_PENDING.map((row) => (
            <AgentUsesRowSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={row.value} />
          ))}
        </Group>
        <Group label={LAST_USES} note={RECENT_NOTE}>
          {USES_PENDING.map((row) => (
            <AgentUsesRowSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={row.value} />
          ))}
        </Group>
      </Groups>
    </Skeleton>
  );
}

function Content({ query, servers }: { query: UseQueryResult<Usage>; servers: UseQueryResult<Server[]> }): ReactNode {
  const usage = query.data;
  if (usage === undefined && query.error !== null) return <ErrorState title="Could not load how this skill is used" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />;
  if (usage === undefined || (servers.data === undefined && servers.error === null)) return <BodySkeleton />;
  return (
    <Dimmed dim={query.isPlaceholderData}>
      <Body usage={usage} servers={servers.data} />
    </Dimmed>
  );
}

export function SkillUsage({ id }: { id: string }): ReactNode {
  const [days, setDays] = useState<UsageDays>(LIST_DAYS);
  const query = useSkillUsageQuery(id, days);
  const servers = useServersQuery();
  return (
    <Readable gap={16}>
      <UsageTitle label="Usage" days={days} onDays={setDays} />
      <Content query={query} servers={servers} />
    </Readable>
  );
}
