import type { Member } from '@metro-labs/client/api/organization';
import { useOrganizationQuery } from './queries.js';

const NO_MEMBERS: readonly Member[] = [];

export function useMembers(): readonly Member[] | null {
  const organization = useOrganizationQuery();
  if (organization.data !== undefined) return organization.data.members;
  return organization.error === null ? null : NO_MEMBERS;
}
