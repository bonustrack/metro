import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { accountScopeIdentity } from '@metro-labs/client/auth/account';
import { fetchAgentSkills, fetchOrgSkill, fetchOrgSkills, fetchSkillRevision, type SkillDetail, type SkillList, type SkillRevision, type SkillRow } from '@metro-labs/client/api/org-skills';
import { fetchSkillSources, type SkillSource } from '@metro-labs/client/api/org-skill-sources';
import { orgKey } from './queries.js';

const SKILLS = 'org-skills';
const SKILL = 'org-skill';
const SOURCES = 'org-skill-sources';
const SOURCES_POLL_MS = 5_000;

const scope = (): string => String(accountScopeIdentity());

export const useOrgSkillsQuery = (): UseQueryResult<SkillList> =>
  useQuery({ queryKey: orgKey(SKILLS, scope()), queryFn: fetchOrgSkills, staleTime: 30_000, retry: false });

export const useAgentSkillsQuery = (agent: string): UseQueryResult<SkillRow[]> =>
  useQuery({ queryKey: orgKey(SKILLS, scope(), 'agent', agent), queryFn: () => fetchAgentSkills(agent), staleTime: 30_000, retry: false });

export const useOrgSkillQuery = (id: string): UseQueryResult<SkillDetail> =>
  useQuery({ queryKey: orgKey(SKILL, scope(), id), queryFn: () => fetchOrgSkill(id), staleTime: 30_000, retry: false });

export const useSkillRevisionQuery = (id: string, revision: number): UseQueryResult<SkillRevision> =>
  useQuery({ queryKey: orgKey(SKILL, scope(), id, 'revision', String(revision)), queryFn: () => fetchSkillRevision(id, revision), staleTime: Infinity, retry: false });

const syncing = (sources: SkillSource[] | undefined): number | false => (sources?.some((source) => source.status === 'pending') === true ? SOURCES_POLL_MS : false);

export const useSkillSourcesQuery = (): UseQueryResult<SkillSource[]> =>
  useQuery({ queryKey: orgKey(SOURCES, scope()), queryFn: fetchSkillSources, staleTime: 30_000, retry: false, refetchInterval: (query) => syncing(query.state.data) });

export async function refreshSkillList(client: QueryClient): Promise<void> {
  await Promise.all([client.invalidateQueries({ queryKey: orgKey(SKILLS) }), client.invalidateQueries({ queryKey: orgKey(SOURCES) })]);
}

export async function refreshSkills(client: QueryClient): Promise<void> {
  await Promise.all([refreshSkillList(client), client.invalidateQueries({ queryKey: orgKey(SKILL) })]);
}
