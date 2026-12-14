import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { deleteAgentSession, fetchAgentSessions, type AgentSessions } from '@metro-labs/client/api/agent-sessions';
import type { ClaudeSession } from '@metro-labs/client/api/claude';
import { HttpError } from '@metro-labs/client/api/client';
import { currentServer } from '@metro-labs/client/auth/daemon';
import type { Selection } from '@metro-labs/client/selection';
import { logError } from './log.js';
import { orgKey } from './queries.js';

export type SessionSource = 'none' | 'pending' | 'metro' | 'off' | 'admins' | 'failed';

export const ADMINS_ONLY = "Only an admin of the organization can read this agent's conversations.";
export const NOT_SAVED = "This agent's conversations are not saved in Metro yet.";
const SESSION_SEGMENT = 'metro';
const LIVE_MS = 5_000;
const SOURCE_MS = 60_000;

const refused = (err: unknown): boolean => err instanceof HttpError && err.status === 403;

export const sessionsKey = (agent: string): string[] => orgKey('agent-sessions', agent);

export const sessionTarget = (project: string, id: string | null): Selection => ({ kind: 'sessions', project, claudeProject: id === null ? null : SESSION_SEGMENT, id });

export function sourceOf(agent: string | null, query: Pick<UseQueryResult<AgentSessions>, 'data' | 'error'>): SessionSource {
  if (agent === null) return 'none';
  if (query.data !== undefined) return query.data.saving ? 'metro' : 'off';
  if (query.error === null) return 'pending';
  return refused(query.error) ? 'admins' : 'failed';
}

export const unreadable = (source: SessionSource): boolean => source === 'none' || source === 'off' || source === 'admins';

export function useAgentSessions(pollMs = LIVE_MS): { agent: string | null; query: UseQueryResult<AgentSessions>; source: SessionSource } {
  const agent = currentServer()?.id ?? null;
  const query = useQuery({
    queryKey: sessionsKey(agent ?? 'none'),
    queryFn: () => fetchAgentSessions(agent ?? ''),
    enabled: agent !== null,
    refetchInterval: (state) => (state.state.data?.saving === true ? pollMs : SOURCE_MS),
    retry: (count, err) => !(err instanceof HttpError && err.status < 500) && count < 2,
  });
  return { agent, query, source: sourceOf(agent, query) };
}

export interface SessionsRead {
  data: AgentSessions | null | undefined;
  error: unknown;
}

const NO_AGENT: SessionsRead = { data: null, error: null };

export function useConversations(): SessionsRead {
  const { agent, query } = useAgentSessions(SOURCE_MS);
  return agent === null ? NO_AGENT : query;
}

export const conversationCount = (sessions: AgentSessions | null | undefined): number | undefined => (sessions?.saving === true ? sessions.sessions.length : undefined);

export interface SessionList {
  source: SessionSource;
  data: ClaudeSession[] | undefined;
  error: Error | null;
  refetch: () => void;
}

export function useSessionList(pollMs = LIVE_MS): SessionList {
  const { query, source } = useAgentSessions(pollMs);
  const refetch = (): void => {
    query.refetch().catch(logError('sessions: the list could not be read again'));
  };
  return { source, data: source === 'metro' ? query.data?.sessions : undefined, error: query.error, refetch };
}

export async function removeMetroSession(client: QueryClient, agent: string, id: string): Promise<void> {
  await deleteAgentSession(agent, id);
  await client.invalidateQueries({ queryKey: sessionsKey(agent) });
}
