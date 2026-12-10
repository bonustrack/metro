import type { ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { metroSkillsFor } from '@metro-labs/client/api/metro-skills';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { FileMark, MarkSkeleton, SkillMark } from './SkillMark.js';
import { isSkillAdmin } from './SkillList.js';
import { useAgentSkillsQuery } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';
import { skillLine } from '../../lib/skill-words.js';
import { useDocumentTitle } from '../../lib/title.js';
import { NOT_SHARED_NOTE } from '../../lib/not-shared.js';

const GIVEN = 'Skills';
const SERVER = 'Server';
const METRO = 'From Metro';
const NONE = 'This agent has no skills from the organization yet.';
const MEMBER_NOTE = 'Only an admin of the organization gives skills to agents.';
const THROUGH_METRO = 'The agent loads these skills from Metro when it needs one';
const THROUGH_NOTE = 'A change applies the next time the agent loads the skill, and a new skill reaches its list within 5 minutes.';
const METRO_NOTE = "Metro's own skills are read only. Every agent has stage and memory; the metro rules are for an agent with a server.";

const GIVEN_PENDING = [
  { title: 92, line: ['96%', '54%'] },
  { title: 124, line: ['92%', '38%'] },
] as const;
const NOTE_PENDING = 360;

function GiveRow(): ReactNode {
  const palette = useKitPalette();
  return <Item title="Give skills" subtitle="Choose them in the organization's Skills section" leading={<Icon name="plus" size={ICON_SIZE.md} color={palette.link} />} href={routeHash({ kind: 'org-skills' })} />;
}

function givenNote(rows: readonly SkillRow[], admin: boolean): string | undefined {
  if (!admin) return rows.length === 0 ? NOT_SHARED_NOTE : MEMBER_NOTE;
  return rows.length === 0 ? NONE : undefined;
}

function GivenSkeleton(): ReactNode {
  const admin = isSkillAdmin();
  return (
    <Group label={GIVEN} note={admin ? undefined : <SkeletonText size="xs" width={NOTE_PENDING} />}>
      <Skeleton>
        {GIVEN_PENDING.map((row) => (
          <ItemSkeleton key={row.title} title={row.title} subtitle={row.line} leading={<MarkSkeleton />} chevron />
        ))}
      </Skeleton>
      {admin ? <GiveRow /> : null}
    </Group>
  );
}

function GivenGroup({ agent }: { agent: string }): ReactNode {
  const given = useAgentSkillsQuery(agent);
  const admin = isSkillAdmin();
  if (given.data === undefined && given.error !== null) return <ErrorState title="Could not load this agent's skills" text={queryError(given.error, 'Metro did not answer.')} onRetry={given.refetch} />;
  if (given.data === undefined) return <GivenSkeleton />;
  return (
    <Group label={GIVEN} note={givenNote(given.data, admin)}>
      {given.data.map((skill) => (
        <Item key={skill.id} title={skill.name} subtitle={skillLine(skill)} leading={<SkillMark skill={skill} />} href={routeHash({ kind: 'org-skill', id: skill.id })} />
      ))}
      {admin ? <GiveRow /> : null}
    </Group>
  );
}

function ServerGroup(): ReactNode {
  return (
    <Group label={SERVER} note={THROUGH_NOTE}>
      <Item title={THROUGH_METRO} chevron={false} />
    </Group>
  );
}

function MetroGroup({ server }: { server: boolean }): ReactNode {
  return (
    <Group label={METRO} note={METRO_NOTE}>
      {metroSkillsFor(server).map((skill) => (
        <Item key={skill.name} title={skill.name} subtitle={skill.description} leading={<FileMark icon="book" />} chevron={false} />
      ))}
    </Group>
  );
}

export function BoxSkills({ agent }: { agent: string | null }): ReactNode {
  useDocumentTitle('Skills');
  return (
    <Groups>
      {agent === null ? <GivenSkeleton /> : <GivenGroup agent={agent} />}
      <ServerGroup />
      <MetroGroup server />
    </Groups>
  );
}

export function RemoteSkillsPage({ agent }: { agent: string }): ReactNode {
  useDocumentTitle('Skills');
  return (
    <AgentDeepPage project={agent} tab="home" trail={[{ label: 'Skills' }]} title="Skills" subtitle="The skills this agent has.">
      <Groups>
        <GivenGroup agent={agent} />
        <MetroGroup server={false} />
      </Groups>
    </AgentDeepPage>
  );
}
