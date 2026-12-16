import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Text } from '@stage-labs/kit/react-native/text';
import type { GrantItem } from '@metro-labs/client/api/grants';
import type { ModelRoute } from '@metro-labs/client/api/model-route';
import { clearModelRoute, setModelRoute, type OpenRouterReturn, type OrgModels } from '@metro-labs/client/api/org-models';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { KebabMenu } from '../KebabMenu.js';
import { type RouteScope } from '../RouteEditor.js';
import { useRouteControl } from '../route-actions.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { RouteItem } from './RouteLine.js';
import { GatewayHeader } from './GatewayHeader.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { gatewayPage, routeUsers } from '../model-view.js';
import { AvatarStack, AvatarStackSkeleton, serverNames } from './RouteParts.js';
import { OrgRouteSetup, RouteSetupSkeleton } from './RouteSetup.js';
import { People } from '../people/People.js';
import { OpenRouterNote, useOpenRouterReturn } from './OpenRouterReturn.js';
import { afterModelChange, useOrgModelsQuery } from '../../lib/model-queries.js';
import { agentsWord, namesLine } from '../../lib/model-words.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { go } from '../../lib/nav.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const MEMBER_NOTE = 'Only an admin of the organization can change the models.';
const GATEWAY: GrantItem = { kind: 'gateway' };
const NO_ACCOUNT = 'Add a Claude subscription, ChatGPT, Gemini, OpenRouter, Routeway, an Anthropic key or Amazon Bedrock first. Then choose the model every agent uses.';
const WHO = 'An agent';
const USED_PENDING = { title: 60, line: 128, avatars: 3 };

function useScope(list: OrgModels): RouteScope {
  const client = useQueryClient();
  return {
    route: list.default,
    connections: list.connections,
    empty: <Text size="md" color="secondary">Add an account first.</Text>,
    save: async (route: ModelRoute) => {
      await setModelRoute(null, route);
      await afterModelChange(client);
    },
  };
}

function Route({ list }: { list: OrgModels }): ReactNode {
  const scope = useScope(list);
  const control = useRouteControl(scope.route, scope.save);
  return <OrgRouteSetup route={list.default} connections={list.connections} who={WHO} edit={list.admin ? { control, scope } : undefined} />;
}

function sharedLine(shared: Server[], own: Server[]): string {
  if (shared.length > 0) return namesLine(serverNames(shared));
  return own.length === 0 ? 'The organization has no agent yet.' : 'Every agent has its own route.';
}

function UsedByGroup({ children }: { children: ReactNode }): ReactNode {
  return <Group label="Used by">{children}</Group>;
}

function UsedBySkeleton(): ReactNode {
  return (
    <UsedByGroup>
      <ItemSkeleton title={USED_PENDING.title} subtitle={USED_PENDING.line} leading={<AvatarStackSkeleton count={USED_PENDING.avatars} />} />
    </UsedByGroup>
  );
}

function Agents({ list }: { list: OrgModels }): ReactNode {
  const { data, error, refetch } = useServersQuery();
  if (data === undefined)
    return error === null ? (
      <Skeleton>
        <UsedBySkeleton />
      </Skeleton>
    ) : (
      <ErrorState title="Could not load the agents" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />
    );
  const { shared, own } = routeUsers(data, list);
  return (
    <>
      <UsedByGroup>
        <Item title={agentsWord(shared.length)} subtitle={sharedLine(shared, own)} leading={shared.length === 0 ? undefined : <AvatarStack servers={shared} />} />
      </UsedByGroup>
      {own.length === 0 ? null : (
        <Group label="Own route" note="These agents use their own route. Change it on the agent’s Gateway page.">
          {own.map((server) => (
            <RouteItem key={server.id} list={list} route={list.agents[server.id] ?? null} title={serverLabel(server)}
              leading={<AgentAvatar seed={agentSeed(server)} src={server.avatar} size={AVATAR_SIZE.row} />} href={routeHash(gatewayPage(server))} />
          ))}
        </Group>
      )}
    </>
  );
}

function RemoveMenu(): ReactNode {
  const client = useQueryClient();
  const removing = useConfirm(async () => {
    await clearModelRoute(null);
    await afterModelChange(client);
  }, 'Could not remove the default route.');
  return (
    <>
      <KebabMenu label="Default route menu" items={[{ label: 'Remove the default route', icon: 'trash', danger: true, onSelect: removing.show }]} />
      <ConfirmDialog confirming={removing} title="Remove the default route?" lines={['Agents without their own route have no model until you choose a new one.']} action="Remove" />
    </>
  );
}

function NoAccount({ admin }: { admin: boolean }): ReactNode {
  return <StateBlock icon="processor" title="No account yet" text={NO_ACCOUNT} action={admin ? { label: 'Add an account', primary: true, onPress: () => { go({ kind: 'org-model-add' }); } } : undefined} />;
}

interface UnloadedProps {
  error: Error | null;
  refetch: () => Promise<unknown>;
  back: OpenRouterReturn | null;
}

function Unloaded({ error, refetch, back, admin }: UnloadedProps & { admin: boolean }): ReactNode {
  if (error === null)
    return (
      <>
        <OpenRouterNote back={back} />
        <Skeleton>
          <Groups>
            <RouteSetupSkeleton who={WHO} editable={admin} />
            <UsedBySkeleton />
          </Groups>
        </Skeleton>
      </>
    );
  if (gatewayRefused(error)) return <GatewayNotShared />;
  return <ErrorState title="Could not load the models" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
}

function Loading({ error, refetch, back }: UnloadedProps): ReactNode {
  const admin = activeAccount()?.role === 'admin';
  return (
    <Groups>
      <GatewayHeader tab="route" title="Default route" subtitle={error === null && !admin ? MEMBER_NOTE : undefined} />
      <Unloaded error={error} refetch={refetch} back={back} admin={admin} />
    </Groups>
  );
}

function Body(): ReactNode {
  const { data, error, refetch } = useOrgModelsQuery();
  const back = useOpenRouterReturn();
  useDocumentTitle('Default route');
  if (data === undefined) return <Loading error={error} refetch={refetch} back={back} />;
  return (
    <Groups>
      <GatewayHeader tab="route" title="Default route" subtitle={data.admin ? undefined : MEMBER_NOTE} action={data.admin && data.default !== null ? <RemoveMenu /> : undefined} />
      <OpenRouterNote back={back} />
      {data.connections.length === 0 && data.default === null ? <NoAccount admin={data.admin} /> : <Route list={data} />}
      <Agents list={data} />
      {data.admin ? <People item={GATEWAY} name="Gateway" label="Who can use the gateway" /> : null}
    </Groups>
  );
}

export function DefaultRoute(): ReactNode {
  const scope = useConnectorScope();
  return <Body key={scope} />;
}
