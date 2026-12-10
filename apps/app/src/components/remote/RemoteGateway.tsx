import { type ReactNode } from 'react';
import type { OrgModels } from '@metro-labs/client/api/org-models';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ownNote, ownRouteNote, RouteChoice, RouteChoiceSkeleton, UsageAndLinks, UsageAndLinksSkeleton, useEditing } from '../models/AgentRoute.js';
import { OrgRouteSetup, RouteSetupSkeleton } from '../models/RouteSetup.js';
import { NoteRow } from '../settings/rows.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { useOrgModelsQuery } from '../../lib/model-queries.js';
import { queryError } from '../../lib/queries.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const NO_MODEL_ADMIN = 'No model is set up for this agent yet: choose one below, or a default route on the organization’s Gateway page.';
const NO_MODEL_MEMBER = 'No model is set up for this agent yet: an admin of the organization can choose one.';

function Route({ org, agent, name }: { org: OrgModels; agent: string; name: string }): ReactNode {
  const editing = useEditing(org, agent);
  const { admin } = org;
  const route = editing.scope.route;
  return (
    <>
      {route === null ? (
        <Group label="Needs attention">
          <NoteRow text={admin ? NO_MODEL_ADMIN : NO_MODEL_MEMBER} danger />
        </Group>
      ) : null}
      <RouteChoice editing={editing} name={name} locked={!admin} />
      <OrgRouteSetup route={route} connections={org.connections} who={name} mainNote={admin ? ownNote(editing, name) : undefined} edit={admin ? { control: editing.control, scope: editing.scope } : undefined} />
    </>
  );
}

function GatewaySkeleton({ agent, name }: { agent: string; name: string }): ReactNode {
  const admin = activeAccount()?.role === 'admin';
  return (
    <Skeleton>
      <Groups>
        <RouteChoiceSkeleton locked={!admin} />
        <RouteSetupSkeleton who={name} mainNote={admin ? <SkeletonText size="xs" sample={ownRouteNote(name)} /> : undefined} editable={admin} />
        <UsageAndLinksSkeleton agent={agent} />
      </Groups>
    </Skeleton>
  );
}

export function RemoteGateway({ agent, name }: { agent: string; name: string }): ReactNode {
  const org = useOrgModelsQuery();
  if (org.data === undefined) {
    if (org.error === null) return <GatewaySkeleton agent={agent} name={name} />;
    if (gatewayRefused(org.error)) return <GatewayNotShared />;
    return <ErrorState title="Could not load the models" text={queryError(org.error, 'Metro did not answer.')} onRetry={org.refetch} />;
  }
  return (
    <Groups>
      <Route org={org.data} agent={agent} name={name} />
      <UsageAndLinks agent={agent} />
    </Groups>
  );
}
