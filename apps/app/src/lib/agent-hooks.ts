import { serverLabel } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { useServersQuery } from './queries.js';

export function useAgentName(): string {
  const { data } = useServersQuery();
  const here = currentServer();
  const server = data?.find((s) => s.id === here?.id);
  return server === undefined ? 'the agent' : serverLabel(server);
}
