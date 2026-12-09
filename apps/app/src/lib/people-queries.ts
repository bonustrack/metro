import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { fetchRoles, type OrgRole } from '@metro-labs/client/api/roles';
import { fetchGrants, grantPath, type Grant, type GrantItem } from '@metro-labs/client/api/grants';
import { orgKey } from './queries.js';

const ROLES = 'roles';
const GRANTS = 'grants';

export const rolesKey = (): string[] => orgKey(ROLES);

export const grantsKey = (item: GrantItem): string[] => orgKey(GRANTS, grantPath(item));

export const useRolesQuery = (): UseQueryResult<OrgRole[] | null> => useQuery({ queryKey: rolesKey(), queryFn: fetchRoles, staleTime: 30_000, retry: false });

export const useGrantsQuery = (item: GrantItem): UseQueryResult<Grant[] | null> => useQuery({ queryKey: grantsKey(item), queryFn: () => fetchGrants(item), staleTime: 30_000, retry: false });

export function keepRole(client: QueryClient, role: OrgRole): void {
  client.setQueryData<OrgRole[] | null>(rolesKey(), (roles) => (roles === undefined || roles === null ? roles : roles.some((one) => one.id === role.id) ? roles.map((one) => (one.id === role.id ? role : one)) : [...roles, role]));
}

export function dropRole(client: QueryClient, id: string): void {
  client.setQueryData<OrgRole[] | null>(rolesKey(), (roles) => (roles === undefined || roles === null ? roles : roles.filter((one) => one.id !== id)));
}

export const keepGrants = (client: QueryClient, item: GrantItem, grants: Grant[]): void => {
  client.setQueryData<Grant[] | null>(grantsKey(item), grants);
};

export async function refreshGrants(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: orgKey(GRANTS) });
}
