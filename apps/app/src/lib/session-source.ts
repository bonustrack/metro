import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { deleteAgentSession, fetchAgentSessions, type AgentSessions } from '@metro-labs/client/api/agent-sessions';
import { fetchClaudeSessions, type ClaudeSession } from '@metro-labs/client/api/claude';
import { HttpError } from '@metro-labs/client/api/client';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { logError } from './log.js';
import { orgKey, useBoxQuery } from './queries.js';

export type SessionSource = 'pending' | 'metro' | 'box' | 'admins';

export const HOME_PROJECT = '-home-agent';
export const ADMINS_ONLY = "Only an admin of the organization can read this agent's conversations.";
const LIVE_MS = 5_000;
const SOURCE_MS = 60_000;

const refused = (err: unknown): boolean => err instanceof HttpError && err.status === 403;

export function sourceOf(agent: string | null, query: Pick<UseQueryResult<AgentSessions>, 'data' | 'error'>): SessionSource {
  if (agent === null) return 'box';
  if (query.data !== undefined) return query.data.saving ? 'metro' : 'box';
  if (query.error === null) return 'pending';
  return refused(query.error) ? 'admins' : 'box';
}

export function useAgentSessions(pollMs = LIVE_MS): { agent: string | null; query: UseQueryResult<AgentSessions>; source: SessionSource } {
  const agent = currentServer()?.id ?? null;
  const query = useQuery({
    queryKey: orgKey('agent-sessions', agent ?? 'none'),
    queryFn: () => fetchAgentSessions(agent ?? ''),
    enabled: agent !== null,
    refetchInterval: (state) => (state.state.data?.saving === true ? pollMs : SOURCE_MS),
    retry: (count, err) => !(err instanceof HttpError && err.status < 500) && count < 2,
  });
  return { agent, query, source: sourceOf(agent, query) };
}

export interface SessionList {
  source: SessionSource;
  data: ClaudeSession[] | undefined;
  error: Error | null;
  refetch: () => void;
}

export function useSessionList(project: string, pollMs = LIVE_MS): SessionList {
  const { query, source } = useAgentSessions(pollMs);
  const box = useBoxQuery(['claude-sessions', project], () => fetchClaudeSessions(project), { refetchInterval: pollMs, enabled: source === 'box' });
  if (source === 'metro') return { source, data: query.data?.sessions, error: query.error, refetch: () => { query.refetch().catch(logError('sessions: the list could not be read again')); } };
  if (source === 'admins') return { source, data: undefined, error: new Error(ADMINS_ONLY), refetch: () => undefined };
  if (source === 'pending') return { source, data: undefined, error: null, refetch: () => undefined };
  return { source, data: box.data, error: box.error, refetch: () => { box.refetch().catch(logError('sessions: the list could not be read again')); } };
}

export async function removeMetroSession(client: QueryClient, agent: string, id: string): Promise<void> {
  await deleteAgentSession(agent, id);
  await client.invalidateQueries({ queryKey: orgKey('agent-sessions', agent) });
}
