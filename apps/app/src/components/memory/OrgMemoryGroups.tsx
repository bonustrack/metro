import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import type { AgentMemoryUsage, OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { noteTitle } from '../memory-tree.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { movedTarget } from '../../lib/agent-memory.js';
import { NONE_QUIET, QUIET_NOTE, readsWords } from '../../lib/memory-usage.js';
import { agentActivityWords, agentNameOf, agentNotesLine, mostReadLine, orgEverRead, quietAgents, quietValue, withNotes } from '../../lib/org-memory.js';

interface GroupsProps {
  usage: OrgMemoryActivity;
  servers: readonly Server[] | undefined;
}

const memoryHref = (agent: string): string => routeHash({ kind: 'memory', project: agent, claudeProject: null, file: null });

function Avatar({ agent, servers }: { agent: string; servers: readonly Server[] | undefined }): ReactNode {
  const server = servers?.find((one) => one.id === agent);
  return <AgentAvatar seed={server?.host ?? agent} src={server?.avatar ?? null} size={AVATAR_SIZE.row} />;
}

function AgentRow({ agent, servers, subtitle, value }: { agent: AgentMemoryUsage; servers: readonly Server[] | undefined; subtitle: string; value: string }): ReactNode {
  return <Item title={agentNameOf(agent, servers)} subtitle={subtitle} value={value} leading={<Avatar agent={agent.id} servers={servers} />} href={memoryHref(agent.id)} />;
}

export function ByAgent({ usage, servers }: GroupsProps): ReactNode {
  return (
    <Group label="By agent">
      {withNotes(usage).map((agent) => (
        <AgentRow key={agent.id} agent={agent} servers={servers} subtitle={agentNotesLine(agent)} value={agentActivityWords(agent)} />
      ))}
    </Group>
  );
}

export function MostRead({ usage, servers }: GroupsProps): ReactNode {
  if (usage.mostRead.length === 0) return null;
  const nameOf = (id: string): string => agentNameOf(usage.agents.find((agent) => agent.id === id) ?? { id, name: null }, servers);
  return (
    <Group label="Most read">
      {usage.mostRead.map((note) => (
        <Item
          key={note.note}
          title={noteTitle(note.path)}
          subtitle={mostReadLine(note, nameOf(note.agent))}
          value={readsWords(note.reads)}
          leading={<Avatar agent={note.agent} servers={servers} />}
          href={routeHash(movedTarget(note.agent, note.path))}
        />
      ))}
    </Group>
  );
}

export function NotRead({ usage, servers }: GroupsProps): ReactNode {
  if (!orgEverRead(usage)) return null;
  const rows = quietAgents(usage);
  return (
    <Group label="Not read" note={QUIET_NOTE}>
      {rows.length === 0 ? (
        <Text size="md" color="secondary">
          {NONE_QUIET}
        </Text>
      ) : (
        rows.map((row) => <AgentRow key={row.agent.id} agent={row.agent} servers={servers} subtitle={row.line} value={quietValue(row)} />)
      )}
    </Group>
  );
}
