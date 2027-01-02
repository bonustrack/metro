import { type ReactNode } from 'react';
import type { Selection } from '@metro-labs/client/selection';
import { AppShell } from '../shell/AppShell.js';
import { Jump } from '../jump/Jump.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AdminAgents, AdminAgentsSkeleton } from './AdminAgents.js';
import { AdminOrganizations, AdminOrganizationsSkeleton } from './AdminOrganizations.js';
import { AdminOverview, AdminOverviewSkeleton } from './AdminOverview.js';
import { AdminUsers, AdminUsersSkeleton } from './AdminUsers.js';
import { OrganizationPage, OrganizationPageSkeleton } from './OrganizationPage.js';
import { UserPage, UserPageSkeleton } from './UserPage.js';
import { useOperator } from '../../lib/operator.js';
import { isAdminSelection, type AdminSelection } from '../../lib/shell-sections.js';

const FLUID = new Set<AdminSelection['kind']>(['admin-agents', 'admin-users', 'admin-organizations']);

function AdminPage({ selection }: { selection: AdminSelection }): ReactNode {
  if (selection.kind === 'admin-agents') return <AdminAgents />;
  if (selection.kind === 'admin-users') return <AdminUsers />;
  if (selection.kind === 'admin-user') return <UserPage key={selection.id} id={selection.id} />;
  if (selection.kind === 'admin-organizations') return <AdminOrganizations />;
  if (selection.kind === 'admin-organization') return <OrganizationPage key={selection.id} id={selection.id} />;
  return <AdminOverview />;
}

function AdminPageSkeleton({ selection }: { selection: AdminSelection }): ReactNode {
  if (selection.kind === 'admin-agents') return <AdminAgentsSkeleton />;
  if (selection.kind === 'admin-users') return <AdminUsersSkeleton />;
  if (selection.kind === 'admin-user') return <UserPageSkeleton key={selection.id} id={selection.id} />;
  if (selection.kind === 'admin-organizations') return <AdminOrganizationsSkeleton />;
  if (selection.kind === 'admin-organization') return <OrganizationPageSkeleton key={selection.id} id={selection.id} />;
  return <AdminOverviewSkeleton />;
}

export function AdminArea({ selection, onLock }: { selection: AdminSelection; onLock: () => void }): ReactNode {
  const operator = useOperator();
  const tabPage = (at: Selection): ReactNode => (operator === true && isAdminSelection(at) ? <AdminPage selection={at} /> : null);
  return (
    <>
      <AppShell selection={selection} onLock={onLock} tabPage={tabPage} fluid={FLUID.has(selection.kind)}>
        {operator === null ? <AdminPageSkeleton selection={selection} /> : null}
        {operator === true ? <AdminPage selection={selection} /> : null}
        {operator === false ? <StateBlock icon="shield" title="This page is for the Metro operator" text="Sign in with the operator account to see every agent, user and organization." /> : null}
      </AppShell>
      <Jump />
    </>
  );
}
