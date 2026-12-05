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
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { AgentUsesRow, Dimmed, UsageTitle, UsesChart } from './UsageParts.js';
import { useSkillUsageQuery } from '../../lib/org-skill-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { lastUsedLine, LIST_DAYS, NO_SKILL_USE, recentLine, skillTotalWords, usesWords } from '../../lib/skill-usage.js';

const RECENT_NOTE = 'Newest first, the last 50 at most, whatever the range above.';

function Body({ usage, servers }: { usage: Usage; servers: readonly Server[] | undefined }): ReactNode {
  if (usage.total === 0 && usage.recent.length === 0)
    return (
      <Text size="md" color="secondary">
        {NO_SKILL_USE}
      </Text>
    );
  return (
    <Groups>
      <Column gap={16}>
        <Text size="md">{skillTotalWords(usage)}</Text>
        {usage.total === 0 ? null : <UsesChart perDay={usage.perDay} total={usage.total} days={usage.days} />}
      </Column>
      {usage.agents.length === 0 ? null : (
        <Group label="By agent">
          {usage.agents.map((agent) => (
            <AgentUsesRow key={agent.id} agent={agent} servers={servers} subtitle={lastUsedLine(agent.lastUsedAt)} value={usesWords(agent.uses)} />
          ))}
        </Group>
      )}
      {usage.recent.length === 0 ? null : (
        <Group label="Last uses" note={RECENT_NOTE}>
          {usage.recent.map((use) => (
            <AgentUsesRow key={use.id} agent={{ id: use.agent, name: use.agentName }} servers={servers} subtitle={recentLine(use)} value={whenLabel(use.at)} />
          ))}
        </Group>
      )}
    </Groups>
  );
}

function Content({ query, servers }: { query: UseQueryResult<Usage>; servers: UseQueryResult<Server[]> }): ReactNode {
  const usage = query.data;
  if (usage === undefined && query.error !== null) return <ErrorState title="Could not load how this skill is used" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />;
  if (usage === undefined || (servers.data === undefined && servers.error === null)) return <RowsSkeleton rows={3} leading={false} trailing={false} />;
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
