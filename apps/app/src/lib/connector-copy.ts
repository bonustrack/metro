import type { OrganizationRow } from '@metro-labs/client/api/auth';
import type { CopiedOrgConnector } from '@metro-labs/client/api/org-connectors';
import { namedSegment } from '@metro-labs/client/auth/org-segment';

export function copiedConnectorHash(result: CopiedOrgConnector, destination: OrganizationRow): string {
  return `#/${namedSegment(result.organization, destination.slug)}/organization/connectors/${result.connector.id}/settings`;
}
