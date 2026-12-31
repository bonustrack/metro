import { queryOptions, useQueries, useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { fetchRoles, type OrgRole } from '@metro-labs/client/api/roles';
import { fetchGrants, fetchMemberItems, grantPath, type GrantItem, type ItemAccess, type MemberItem } from '@metro-labs/client/api/grants';
import { orgKey } from './queries.js';

const ROLES = 'roles';
const GRANTS = 'grants';
const MEMBER = 'member';

export const rolesKey = (): string[] => orgKey(ROLES);

export const grantsKey = (item: GrantItem): string[] => orgKey(GRANTS, grantPath(item));

export const useRolesQuery = (): UseQueryResult<OrgRole[] | null> => useQuery({ queryKey: rolesKey(), queryFn: fetchRoles, staleTime: 30_000, retry: false });

const grantsOptions = (item: GrantItem) => queryOptions({ queryKey: grantsKey(item), queryFn: () => fetchGrants(item), staleTime: 30_000, retry: false });

export const useGrantsQuery = (item: GrantItem): UseQueryResult<ItemAccess | null> => useQuery(grantsOptions(item));

export const useEveryGrantsQuery = (items: readonly GrantItem[]): UseQueryResult<ItemAccess | null>[] => useQueries({ queries: items.map(grantsOptions) });

const forgetMembers = (client: QueryClient): void => { client.removeQueries({ queryKey: orgKey(GRANTS, MEMBER) }); };

export function keepRole(client: QueryClient, role: OrgRole): void {
  forgetMembers(client);
  client.setQueryData<OrgRole[] | null>(rolesKey(), (roles) => (roles === undefined || roles === null ? roles : roles.some((one) => one.id === role.id) ? roles.map((one) => (one.id === role.id ? role : one)) : [...roles, role]));
}

export function dropRole(client: QueryClient, id: string): void {
  forgetMembers(client);
  client.setQueryData<OrgRole[] | null>(rolesKey(), (roles) => (roles === undefined || roles === null ? roles : roles.filter((one) => one.id !== id)));
}

export const keepGrants = (client: QueryClient, item: GrantItem, grants: ItemAccess): void => {
  forgetMembers(client);
  client.setQueryData<ItemAccess | null>(grantsKey(item), grants);
};

export async function refreshGrants(client: QueryClient): Promise<void> {
  client.removeQueries({ queryKey: orgKey(GRANTS), type: 'inactive' });
  await client.invalidateQueries({ queryKey: orgKey(GRANTS) });
}

const memberItemsKey = (member: string): string[] => orgKey(GRANTS, MEMBER, member);

export const useMemberItemsQuery = (member: string): UseQueryResult<MemberItem[]> => useQuery({ queryKey: memberItemsKey(member), queryFn: () => fetchMemberItems(member), staleTime: 30_000, retry: false });

export function keepMemberItem(client: QueryClient, member: string, item: GrantItem, items: readonly MemberItem[]): void {
  const path = grantPath(item);
  const same = (row: MemberItem): boolean => grantPath(row.item) === path;
  client.setQueryData<MemberItem[]>(memberItemsKey(member), (held) => (held === undefined ? undefined : [...held.filter((row) => !same(row)), ...items.filter(same)]));
  client.removeQueries({ queryKey: grantsKey(item) });
}
