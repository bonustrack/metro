import { keepPreviousData, useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { accountScopeIdentity } from '@metro-labs/client/auth/account';
import { fetchAgentMemory, type AgentMemory, type MemoryNoteDetail, type MemoryVersionDetail, type NoteList } from '@metro-labs/client/api/agent-memory';
import { fetchMemoryStores, fetchStoreNotes, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import { fetchMemoryUsage, fetchOrgMemoryUsage, type MemoryActivity, type OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { placeCalls, placeKey, type MemoryPlace } from './memory-place.js';
import { orgKey } from './queries.js';
import { useSharedPoll } from './shared-poll.js';

const MEMORY = 'agent-memory';
const LIVE_MS = 30_000;
const USAGE_POLL_MS = 60_000;

const scope = (): string => String(accountScopeIdentity());

export const useAgentMemoryQuery = (agent: string): UseQueryResult<AgentMemory> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent), queryFn: () => fetchAgentMemory(agent), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

const listOf = (place: MemoryPlace): Promise<NoteList> => (place.kind === 'agent' ? fetchAgentMemory(place.agent) : fetchStoreNotes(place.store));

export const useNoteListQuery = (place: MemoryPlace): UseQueryResult<NoteList> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), ...placeKey(place)), queryFn: () => listOf(place), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export const useMemoryNoteQuery = (place: MemoryPlace, id: string): UseQueryResult<MemoryNoteDetail> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), ...placeKey(place), 'note', id), queryFn: () => placeCalls(place).note(id), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export const useMemoryVersionQuery = (place: MemoryPlace, id: string, revision: number): UseQueryResult<MemoryVersionDetail> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), ...placeKey(place), 'note', id, 'version', String(revision)), queryFn: () => placeCalls(place).version(id, revision), staleTime: Infinity, retry: false });

const storesKey = (): string[] => orgKey(MEMORY, scope(), 'stores');

export const useMemoryStoresQuery = (): UseQueryResult<MemoryStore[] | null> =>
  useQuery({ queryKey: storesKey(), queryFn: fetchMemoryStores, staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export function dropStore(client: QueryClient, id: string): void {
  client.setQueryData<MemoryStore[] | null>(storesKey(), (stores) => (stores === undefined || stores === null ? stores : stores.filter((store) => store.id !== id)));
}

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
