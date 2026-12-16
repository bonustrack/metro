import { type ReactNode } from 'react';
import { type BoxServer } from '@metro-labs/client/api/servers';
import { Group } from '../ui/Group.js';
import { Fact } from './rows.js';
import { useClaudeSessionQuery, useClaudeSetupQuery } from '../../lib/queries.js';
import { runnerValue } from '../../lib/settings-values.js';

function Runner(): ReactNode {
  const session = useClaudeSessionQuery().data;
  const setup = useClaudeSetupQuery().data;
  if (session === undefined) return null;
  return <Fact label="Runner" value={runnerValue(session.legacyRunner, setup?.permissionMode)} />;
}

export function TechnicalGroup({ server }: { server: BoxServer }): ReactNode {
  return (
    <Group label="Technical details">
      <Fact label="Agent id" value={server.id} copy />
      <Runner />
    </Group>
  );
}
