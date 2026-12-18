import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { fetchAccessApprovals, fetchMemberKeys, fetchOwnAccess, type AccessApproval, type MemberKey, type OwnAccess } from '@metro-labs/client/api/access';
import { accountScopeIdentity } from '@metro-labs/client/auth/account';
import { useLivePoll } from './live-state.js';
import { orgKey } from './queries.js';
import { useSharedPoll } from './shared-poll.js';

const APPROVALS_POLL_MS = 30_000;

const accessKey = (): string[] => orgKey('own-access', String(accountScopeIdentity()));

const approvalsKey = (): string[] => orgKey('own-access-approvals', String(accountScopeIdentity()));

const memberKeysKey = (membership: string): string[] => orgKey('member-keys', String(accountScopeIdentity()), membership);

export const useOwnAccessQuery = (): UseQueryResult<OwnAccess | null> => useQuery({ queryKey: accessKey(), queryFn: fetchOwnAccess, staleTime: 60_000, retry: false });

export function useHasOwnAccess(): boolean {
  const data = useOwnAccessQuery().data;
  return data !== undefined && data !== null;
}

export const refreshOwnAccess = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: accessKey() });

export function useAccessApprovals(): UseQueryResult<AccessApproval[] | null> {
  useSharedPoll([approvalsKey()], useLivePoll(APPROVALS_POLL_MS));
  return useQuery({ queryKey: approvalsKey(), queryFn: fetchAccessApprovals, staleTime: 15_000, retry: false });
}

export const refreshAccessApprovals = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: approvalsKey() });

export const useMemberKeysQuery = (membership: string): UseQueryResult<MemberKey[] | null> =>
  useQuery({ queryKey: memberKeysKey(membership), queryFn: () => fetchMemberKeys(membership), staleTime: 30_000, retry: false });

export const refreshMemberKeys = (client: QueryClient, membership: string): Promise<void> => client.invalidateQueries({ queryKey: memberKeysKey(membership) });
