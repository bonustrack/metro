import { ApiError } from '@metro-labs/http/api-error';
import { isOrganizationId } from '@metro-labs/http/user-token';
import type { Directory, UserOrganization } from './auth/directory.js';

export type CopyMemberships = (userId: string) => Promise<Pick<UserOrganization, 'id' | 'role'>[]>;

export async function copyOrganizations(directory: Pick<Directory, 'userMemberships'>, userId: string): Promise<Pick<UserOrganization, 'id' | 'role'>[]> {
  try {
    return await directory.userMemberships(userId);
  } catch {
    throw new ApiError('Metro could not verify organization admin memberships. Try again.', 503);
  }
}

export function copyDestination(value: unknown, source: string): string {
  const organization = typeof value === 'string' ? value.trim() : '';
  if (!isOrganizationId(organization)) throw new ApiError('organization must be an organization id', 400);
  if (organization === source) throw new ApiError('Choose another organization for the copy.', 400);
  return organization;
}

export async function requireAdminOfBoth(memberships: CopyMemberships, userId: string, organizations: readonly [string, string], refusal: string): Promise<void> {
  const admins = new Set((await memberships(userId)).filter((membership) => membership.role === 'admin').map((membership) => membership.id));
  if (!organizations.every((organization) => admins.has(organization))) throw new ApiError(refusal, 403);
}
