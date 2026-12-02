import type { Member } from '@metro-labs/client/api/organization';
import { useOrganizationQuery } from '../../lib/queries.js';

export function useMembers(): readonly Member[] | null {
  const organization = useOrganizationQuery();
  if (organization.data !== undefined) return organization.data.members;
  return organization.error === null ? null : [];
}
