import { type ReactNode } from 'react';
import { serverLabel } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { People, PeopleSkeleton } from '../people/People.js';
import { StateBlock } from '../ui/StateBlock.js';
import { useServersQuery } from '../../lib/queries.js';

const LABEL = 'Who can use this agent';
const ADMINS = 'Only an admin of the organization sets who can use an agent.';

export function AgentAccess({ agent, name }: { agent: string; name: string }): ReactNode {
  if (activeAccount()?.role !== 'admin') return <StateBlock icon="users" title="Access is set by admins" text={ADMINS} />;
  return <People item={{ kind: 'agent', id: agent }} name={name} label={LABEL} />;
}

export function BoxAgentAccess({ project }: { project: string }): ReactNode {
  const servers = useServersQuery();
  const id = currentServer()?.id ?? project;
  const server = servers.data?.find((one) => one.id === id);
  if (server === undefined) return <PeopleSkeleton kind="agent" label={LABEL} />;
  return <AgentAccess agent={server.id} name={serverLabel(server)} />;
}
