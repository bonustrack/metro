import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { Server } from '@metro-labs/client/api/servers';
import type { SkillsUsage as Usage, UsageDays, UsesRow } from '@metro-labs/client/api/skill-usage';
import { routeHash } from '@metro-labs/client/route';
import { CallTiles, CallTilesSkeleton } from '../activity/CallTiles.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { Skeleton } from '../ui/Skeleton.js';
import { AgentUsesRow, Dimmed, UsageTitle, UsesChart, UsesChartSkeleton } from './UsageParts.js';
import { queryError } from '../../lib/queries.js';
import { everUsed, isBuiltin, mostUsed, mostUsedLine, noUsesWords, overviewDetails, OVERVIEW_LABELS, overviewTiles, skillsWords, UNUSED_NOTE, unusedGroups, unusedLine, usesWords } from '../../lib/skill-usage.js';

const NONE_UNUSED = 'No skill has gone 30 days without a use.';

const skillHref = (skill: UsesRow): string => routeHash({ kind: 'org-skill', id: skill.id });

interface DaysProps {
  days: UsageDays;
  onDays: (days: UsageDays) => void;
}

function UsesSection({ days, onDays, children }: DaysProps & { children: ReactNode }): ReactNode {
  return (
    <Column gap={16}>
      <UsageTitle label="Uses over time" days={days} onDays={onDays} />
      {children}
    </Column>
  );
}

function UsesFrame({ tiles, chart }: { tiles: ReactNode; chart: ReactNode }): ReactNode {
  return (
    <Column gap={20}>
      {tiles}
      {chart}
    </Column>
  );
}

function Uses({ usage }: { usage: Usage }): ReactNode {
  if (usage.total === 0)
    return (
      <Text size="md" color="secondary">
        {noUsesWords(usage)}
      </Text>
    );
  return <UsesFrame tiles={<CallTiles tiles={overviewTiles(usage)} />} chart={<UsesChart perDay={usage.perDay} total={usage.total} days={usage.days} />} />;
}

export function SkillsUsageSkeleton({ days, onDays }: DaysProps): ReactNode {
  return (
    <UsesSection days={days} onDays={onDays}>
      <Skeleton>
        <UsesFrame tiles={<CallTilesSkeleton labels={OVERVIEW_LABELS} details={overviewDetails(days)} />} chart={<UsesChartSkeleton />} />
      </Skeleton>
    </UsesSection>
  );
}

function MostUsed({ usage }: { usage: Usage }): ReactNode {
  const rows = mostUsed(usage);
  if (rows.length === 0) return null;
  return (
    <Group label="Most used">
      {rows.map((skill) => {
        const builtin = isBuiltin(usage, skill);
        return <Item key={skill.id} title={skill.name} subtitle={mostUsedLine(skill, Date.now(), builtin)} value={usesWords(skill.uses)} href={builtin ? undefined : skillHref(skill)} />;
      })}
    </Group>
  );
}

function ByAgent({ usage, servers }: { usage: Usage; servers: readonly Server[] | undefined }): ReactNode {
  if (usage.agents.length === 0) return null;
  return (
    <Group label="By agent">
      {usage.agents.map((agent) => (
        <AgentUsesRow key={agent.id} agent={agent} servers={servers} subtitle={`Loaded ${skillsWords(agent.skills)}`} value={usesWords(agent.uses)} />
      ))}
    </Group>
  );
}

function Unused({ usage }: { usage: Usage }): ReactNode {
  if (!everUsed(usage)) return null;
  const groups = unusedGroups(usage.skills);
  if (groups.length === 0)
    return (
      <Group label="Unused" note={UNUSED_NOTE}>
        <Text size="md" color="secondary">
          {NONE_UNUSED}
        </Text>
      </Group>
    );
  return groups.map((group, at) => (
    <Group key={group.step} label={group.label} note={at === groups.length - 1 ? UNUSED_NOTE : undefined}>
      {group.skills.map((skill) => (
        <Item key={skill.id} title={skill.name} subtitle={unusedLine(skill)} href={skillHref(skill)} />
      ))}
    </Group>
  ));
}

interface SkillsUsageProps extends DaysProps {
  query: UseQueryResult<Usage>;
  servers: readonly Server[] | undefined;
  after?: ReactNode;
}

export function SkillsUsage({ query, servers, days, onDays, after }: SkillsUsageProps): ReactNode {
  const usage = query.data;
  return (
    <>
      <UsesSection days={days} onDays={onDays}>
        {usage === undefined ? (
          <ErrorState title="Could not load how skills are used" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />
        ) : (
          <Dimmed dim={query.isPlaceholderData}>
            <Uses usage={usage} />
          </Dimmed>
        )}
      </UsesSection>
      {after}
      {usage === undefined || usage.total === 0 ? null : (
        <Dimmed dim={query.isPlaceholderData}>
          <Groups>
            <MostUsed usage={usage} />
            <ByAgent usage={usage} servers={servers} />
          </Groups>
        </Dimmed>
      )}
      {usage === undefined ? null : <Unused usage={usage} />}
    </>
  );
}
