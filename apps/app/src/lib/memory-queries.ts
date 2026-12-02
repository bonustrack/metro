import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { accountScopeIdentity } from '@metro-labs/client/auth/account';
import { fetchAgentMemory, fetchMemoryNote, fetchMemoryVersion, type AgentMemory, type MemoryNoteDetail, type MemoryVersionDetail } from '@metro-labs/client/api/agent-memory';
import { orgKey } from './queries.js';

const MEMORY = 'agent-memory';
const LIVE_MS = 30_000;

const scope = (): string => String(accountScopeIdentity());

export const useAgentMemoryQuery = (agent: string): UseQueryResult<AgentMemory> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent), queryFn: () => fetchAgentMemory(agent), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export const useMemoryNoteQuery = (agent: string, id: string): UseQueryResult<MemoryNoteDetail> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent, 'note', id), queryFn: () => fetchMemoryNote(agent, id), staleTime: 10_000, refetchInterval: LIVE_MS, retry: false });

export const useMemoryVersionQuery = (agent: string, id: string, revision: number): UseQueryResult<MemoryVersionDetail> =>
  useQuery({ queryKey: orgKey(MEMORY, scope(), agent, 'note', id, 'version', String(revision)), queryFn: () => fetchMemoryVersion(agent, id, revision), staleTime: Infinity, retry: false });

export async function refreshMemory(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: orgKey(MEMORY) });
}
