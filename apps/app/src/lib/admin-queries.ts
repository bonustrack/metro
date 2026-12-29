import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { fetchAllAgents, fetchAllOrganizations, fetchReports, fetchUsers, type AgentRow, type OrganizationSummary, type ReportedReply, type UserRow } from '@metro-labs/client/api/admin';
import type { DashboardState } from '@metro-labs/client/api/dashboard';
import { duringUpdate } from '@metro-labs/client/api/servers';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { adminAgents, type AdminAgent } from './admin-agents.js';
import { useAllAgents } from './all-agents.js';
import { useMetroRelease } from './metro-release.js';

export const ADMIN_USERS_KEY = ['admin', 'users'];
export const ADMIN_AGENTS_KEY = ['admin', 'agents'];
export const ADMIN_ORGANIZATIONS_KEY = ['admin', 'organizations'];
export const ADMIN_REPORTS_KEY = ['admin', 'reports'];

export const useAdminReports = (): UseQueryResult<ReportedReply[]> => useQuery({ queryKey: ADMIN_REPORTS_KEY, queryFn: fetchReports, staleTime: 15_000, retry: false });

export const useAdminUsers = (): UseQueryResult<UserRow[]> => useQuery({ queryKey: ADMIN_USERS_KEY, queryFn: fetchUsers, staleTime: 15_000, retry: false });

export const useAdminOrganizations = (): UseQueryResult<OrganizationSummary[]> =>
  useQuery({ queryKey: ADMIN_ORGANIZATIONS_KEY, queryFn: fetchAllOrganizations, staleTime: 15_000, retry: false });

export const useEveryAgent = (): UseQueryResult<AgentRow[]> => useQuery({ queryKey: ADMIN_AGENTS_KEY, queryFn: fetchAllAgents, staleTime: 15_000, retry: false });

const keepUpdating = (host: string, status: Parameters<typeof duringUpdate>[1]): ReturnType<typeof duringUpdate> => duringUpdate(baseFromSegment(host), status);

interface AdminAgentsView {
  rows: AdminAgent[];
  dashboard: DashboardState;
  everyAgent: UseQueryResult<AgentRow[]>;
  latest: string | null;
}

export function useAdminAgents(now: number): AdminAgentsView {
  const dashboard = useAllAgents();
  const everyAgent = useEveryAgent();
  const release = useMetroRelease();
  const latest = release.isError || release.data === undefined ? null : release.data.latest;
  const rows = adminAgents({ dashboard, everyAgent: everyAgent.data, latest, now, updating: keepUpdating });
  return { rows, dashboard, everyAgent, latest };
}
