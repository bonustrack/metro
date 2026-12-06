import { keepPreviousData, useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { accountScopeIdentity } from '@metro-labs/client/auth/account';
import { fetchAgentMemory, fetchMemoryNote, fetchMemoryVersion, type AgentMemory, type MemoryNoteDetail, type MemoryVersionDetail } from '@metro-labs/client/api/agent-memory';
import { fetchMemoryUsage, fetchOrgMemoryUsage, type MemoryActivity, type OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { orgKey } from './queries.js';
import { useSharedPoll } from './shared-poll.js';

const MEMORY = 'agent-memory';
const LIVE_MS = 30_000;
const USAGE_POLL_MS = 60_000;

const scope = (): string => String(accountScopeIdentity());

export const useAgentMemoryQuery = (agent: string): UseQueryResult<AgentMemory> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent), queryFn: () => fetchAgentMemory(agent), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export const useMemoryNoteQuery = (agent: string, id: string): UseQueryResult<MemoryNoteDetail> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent, 'note', id), queryFn: () => fetchMemoryNote(agent, id), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export const useMemoryVersionQuery = (agent: string, id: string, revision: number): UseQueryResult<MemoryVersionDetail> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent, 'note', id, 'version', String(revision)), queryFn: () => fetchMemoryVersion(agent, id, revision), staleTime: Infinity, retry: false });

export function useMemoryUsageQuery(agent: string, days: UsageDays): UseQueryResult<MemoryActivity> {
  const key = orgKey(MEMORY, scope(), agent, 'usage', String(days));
  useSharedPoll([key], USAGE_POLL_MS);
  return useQuery({ queryKey: key, queryFn: ({ signal }) => fetchMemoryUsage(agent, days, signal), staleTime: USAGE_POLL_MS, retry: false, placeholderData: keepPreviousData });
}

export function useOrgMemoryUsageQuery(days: UsageDays): UseQueryResult<OrgMemoryActivity> {
  const key = orgKey(MEMORY, scope(), 'organization', String(days));
  useSharedPoll([key], USAGE_POLL_MS);
  return useQuery({ queryKey: key, queryFn: ({ signal }) => fetchOrgMemoryUsage(days, signal), staleTime: USAGE_POLL_MS, retry: false, placeholderData: keepPreviousData });
}

export async function refreshMemory(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: orgKey(MEMORY) });
}
