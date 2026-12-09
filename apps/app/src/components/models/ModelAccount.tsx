import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { ROUTEWAY_USAGE_URL } from '@metro-labs/client/api/model';
import { deleteOrgModel, updateOrgModel, type OrgModelConnection, type OrgModels } from '@metro-labs/client/api/org-models';
import { providerInfo } from '@metro-labs/client/api/providers';
import { agentSeed, serverLabel } from '@metro-labs/client/api/servers';
import { whenLabel } from '@metro-labs/client/api/when';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { gatewayPage } from '../model-view.js';
import { REVOKE_NOTE } from '../ClaudeConnect.js';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { Icon } from '../Icon.js';
import { NameModal } from '../NameModal.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { AccountLimits } from './AccountLimits.js';
import { GatewayUsage } from './GatewayUsage.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RouteItem } from './RouteLine.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { PageHeader } from '../ui/PageHeader.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { afterModelChange, useOrgModelsQuery } from '../../lib/model-queries.js';
import { accountKind, accountLine, signInTitle, usesConnection } from '../../lib/model-words.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';
import { go } from '../../lib/nav.js';
import { openExternal } from '../../lib/open.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const ZDR_NOTE = 'Only OpenRouter providers that keep no prompts. A model with no such provider stops answering.';

function headerLine(connection: OrgModelConnection): string {
  const kind = accountKind(connection);
  return [kind === connection.label ? null : kind, accountLine(connection).text].filter((part): part is string => part !== null).join(' · ');
}

function ZeroRetention({ connection }: { connection: OrgModelConnection }): ReactNode {
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const change = (zdr: boolean): void => {
    setError(null);
    updateOrgModel(connection.id, { zdr }).then(() => afterModelChange(client)).catch((err: unknown) => { setError(queryError(err, 'Could not change zero data retention.')); });
  };
  return <Item title="Zero data retention" subtitle={error ?? ZDR_NOTE} subtitleTone={error === null ? 'secondary' : 'danger'} trailing={<CheckBox displayStyle="switch" name="Zero data retention" value={connection.zdr} onChange={change} />} />;
}

function UsedIn({ list, connection }: { list: OrgModels; connection: OrgModelConnection }): ReactNode {
  const palette = useKitPalette();
  const { data } = useServersQuery();
  const agents = (data ?? []).filter((server) => usesConnection(list.agents[server.id] ?? null, connection.id));
  const shared = usesConnection(list.default, connection.id);
  return (
    <Group label="Used in" note={!shared && agents.length === 0 ? 'No route uses it yet. Pick it in the default route or in an agent’s own route.' : undefined}>
      {shared ? <RouteItem list={list} route={list.default} title="Default route" leading={<Icon name="route" size={ICON_SIZE.lg} color={palette.link} />} href={routeHash({ kind: 'org-route' })} /> : null}
      {agents.map((server) => (
        <RouteItem key={server.id} list={list} route={list.agents[server.id] ?? null} title={serverLabel(server)} leading={<AgentAvatar seed={agentSeed(server)} src={server.avatar} size={AVATAR_SIZE.row} />} href={routeHash(gatewayPage(server))} />
      ))}
    </Group>
  );
}

function Manage({ connection }: { connection: OrgModelConnection }): ReactNode {
  const client = useQueryClient();
  const [renaming, setRenaming] = useState(false);
  const removing = useConfirm(async () => {
    await deleteOrgModel(connection.id);
    await afterModelChange(client);
  }, 'Could not remove the account.', () => { go({ kind: 'org-route' }); });
  const sign = signInTitle(connection);
  const lines = [`“${connection.label}” and its key or sign-in are removed. Every route that uses it loses it.`, ...(connection.subscription ? [`${REVOKE_NOTE} https://claude.ai/settings`] : [])];
  return (
    <Group label="Account">
      <Item title="Name" value={connection.label} onPress={() => { setRenaming(true); }} />
      <Item title={sign.title} subtitle={sign.subtitle} href={routeHash({ kind: 'org-model-sign-in', id: connection.id })} />
      {connection.provider === 'openrouter' ? <ZeroRetention connection={connection} /> : null}
      {connection.provider === 'routeway' ? <Item title="Usage" subtitle="Usage shows on routeway.ai" onPress={() => { openExternal(ROUTEWAY_USAGE_URL); }} /> : null}
      <Item title={`Remove ${connection.label}`} subtitle={connection.subscription ? 'Revoke the token at claude.ai too' : 'Every route that uses it loses it'} danger chevron={false} onPress={removing.show} />
      <NameModal key={connection.label} title="Rename the account" action="Rename" placeholder={connection.label} initial={connection.label} failure="Could not rename the account." open={renaming}
        onClose={() => { setRenaming(false); }} onSubmit={async (label) => { await updateOrgModel(connection.id, { label }); await afterModelChange(client); }} />
      <ConfirmDialog confirming={removing} title={`Remove ${connection.label}?`} lines={lines} action="Remove account" name={connection.label} />
    </Group>
  );
}

function Facts({ connection }: { connection: OrgModelConnection }): ReactNode {
  const facts: [string, string][] = [['Connection id', connection.id], ['Provider', connection.provider], ...(connection.region === '' ? [] : [['Region', connection.region] as [string, string]]), ...(connection.createdAt === '' ? [] : [['Added', whenLabel(connection.createdAt)] as [string, string]])];
  return <Group label="Technical details">{facts.map(([title, value]) => <Item key={title} title={title} subtitle={value} />)}</Group>;
}

function AccountHeader({ connection }: { connection: OrgModelConnection }): ReactNode {
  const crumbs = useSectionCrumbs('models', connection.label);
  return <PageHeader crumbs={crumbs} title={connection.label} subtitle={headerLine(connection)} leading={<ProviderLogo provider={providerInfo(connection.provider)} size={AVATAR_SIZE.header} />} />;
}

function Unloaded({ error, refetch }: { error: Error | null; refetch: () => Promise<unknown> }): ReactNode {
  if (error === null) return <RowsSkeleton rows={3} />;
  if (gatewayRefused(error)) return <GatewayNotShared />;
  return <ErrorState title="Could not load the models" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
}

function Body({ id }: { id: string }): ReactNode {
  const technical = useTechnicalDetails();
  const { data, error, refetch } = useOrgModelsQuery();
  const connection = data?.connections.find((c) => c.id === id);
  useDocumentTitle(connection?.label ?? 'Account');
  if (data === undefined) return <Unloaded error={error} refetch={refetch} />;
  if (connection === undefined) return <StateBlock icon="processor" title="This account is gone" text="It is not in this organization any more." />;
  return (
    <Groups>
      <AccountHeader connection={connection} />
      <AccountLimits connection={connection} />
      <GatewayUsage agent={null} connection={connection.id} />
      {data.admin ? <Manage connection={connection} /> : <Text size="md" color="secondary">Only an admin of the organization can change the accounts.</Text>}
      <UsedIn list={data} connection={connection} />
      {technical ? <Facts connection={connection} /> : null}
    </Groups>
  );
}

export function ModelAccount({ id }: { id: string }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} />;
}
