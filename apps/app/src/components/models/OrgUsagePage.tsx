import { type ReactNode } from 'react';
import { Groups } from '../ui/Group.js';
import { useDocumentTitle } from '../../lib/title.js';
import { PageHeader } from '../ui/PageHeader.js';
import { GatewayUsage, USAGE_NOTE } from './GatewayUsage.js';

export function OrgUsagePage(): ReactNode {
  useDocumentTitle('Gateway usage');
  return (
    <Groups>
      <PageHeader title="Usage" subtitle={USAGE_NOTE} />
      <GatewayUsage agent={null} />
    </Groups>
  );
}
