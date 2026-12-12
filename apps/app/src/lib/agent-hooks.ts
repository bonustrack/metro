import { serverLabel } from '@metro-labs/client/api/servers';
import { pickHomeProject } from '@metro-labs/client/api/claude';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { useClaudeProjectsQuery, useServersQuery } from './queries.js';
import { HOME_PROJECT, useAgentSessions } from './session-source.js';

export function useAgentName(): string {
  const { data } = useServersQuery();
  const here = currentServer();
  const server = data?.find((s) => s.id === here?.id);
  return server === undefined ? 'the agent' : serverLabel(server);
}

interface HomeProject {
  loading: boolean;
  project: string | null;
  failed?: true;
}

export function useHomeProject(): HomeProject {
  const { data, error } = useClaudeProjectsQuery();
  const { source } = useAgentSessions();
  const fallback = source === 'metro' ? HOME_PROJECT : null;
  if (data !== undefined) return { loading: false, project: pickHomeProject(data) ?? fallback };
  if (fallback !== null && error !== null) return { loading: false, project: fallback };
  return error === null ? { loading: true, project: null } : { loading: true, project: null, failed: true };
}
