import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { setSkillAgents, type SkillRow } from '@metro-labs/client/api/org-skills';
import { isRemote, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { AgentFace, AgentFaceSkeleton } from '../connectors/AgentFace.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText, SwitchSkeleton } from '../ui/Skeleton.js';
import { refreshSkills } from '../../lib/org-skill-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';

interface Pending {
  agent: string;
  on: boolean;
}

interface Toggle {
  pending: Pending | null;
  error: string | null;
  toggle: (server: Server, on: boolean) => void;
}

function useToggle(skill: SkillRow): Toggle {
  const client = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toggle = (server: Server, on: boolean): void => {
    if (pending !== null) return;
    const next = on ? [...skill.agents.filter((id) => id !== server.id), server.id] : skill.agents.filter((id) => id !== server.id);
    setPending({ agent: server.id, on });
    setError(null);
    setSkillAgents(skill.id, next)
      .then(() => refreshSkills(client))
      .catch((err: unknown) => {
        setError(queryError(err, `Could not change ${serverLabel(server)}.`));
      })
      .finally(() => {
        setPending(null);
      });
  };
  return { pending, error, toggle };
}

const LABEL = 'Agents';
const NOTE = 'An agent loads the skills it has at its next sync.';

const NO_BREAK_SPACE = '\u00a0';
const AGENTS_PENDING = [48, 76, 36] as const;
const COUNT_PENDING = 104;

function PendingNote(): ReactNode {
  return (
    <Row align="start">
      <SkeletonText size="xs" width={COUNT_PENDING} />
      <Text size="xs" color="secondary" style={SHRINK}>
        {`${NO_BREAK_SPACE}${NOTE}`}
      </Text>
    </Row>
  );
}

function AgentsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Group label={LABEL} note={<PendingNote />}>
        {AGENTS_PENDING.map((title) => (
          <ItemSkeleton key={title} title={title} leading={<AgentFaceSkeleton />} trailing={<SwitchSkeleton />} />
        ))}
      </Group>
    </Skeleton>
  );
}

const byName = (a: Server, b: Server): number => serverLabel(a).localeCompare(serverLabel(b));

function held(skill: SkillRow, server: Server, pending: Pending | null): boolean {
  return pending?.agent === server.id ? pending.on : skill.agents.includes(server.id);
}

function countWords(count: number): string {
  if (count === 0) return 'No agent has it yet.';
  return `${String(count)} ${count === 1 ? 'agent has it' : 'agents have it'}.`;
}

function AgentSwitches({ skill, servers, admin }: { skill: SkillRow; servers: Server[]; admin: boolean }): ReactNode {
  const toggle = useToggle(skill);
  const count = skill.agents.filter((id) => servers.some((server) => server.id === id)).length;
  return (
    <Group label={LABEL} note={`${countWords(count)} ${NOTE}`} error={toggle.error}>
      {servers.length === 0 ? <Text size="md" color="secondary">No agent with a server yet.</Text> : null}
      {[...servers].sort(byName).map((server) => (
        <Item key={server.id} title={serverLabel(server)} leading={<AgentFace server={server} dot={null} />} chevron={false}
          trailing={<CheckBox displayStyle="switch" value={held(skill, server, toggle.pending)} disabled={!admin || toggle.pending !== null} name={serverLabel(server)} onChange={(on) => { toggle.toggle(server, on); }} />} />
      ))}
    </Group>
  );
}

export function SkillAgents({ skill, admin }: { skill: SkillRow; admin: boolean }): ReactNode {
  const servers = useServersQuery();
  if (servers.data === undefined && servers.error !== null) return <ErrorState title="Could not load the agents" text={queryError(servers.error, 'Metro did not answer.')} onRetry={servers.refetch} />;
  if (servers.data === undefined) return <AgentsSkeleton />;
  return <AgentSwitches skill={skill} servers={servers.data.filter((server) => !isRemote(server))} admin={admin} />;
}
