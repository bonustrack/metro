import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { dollarsWords, type ConnectionUsage, type ModelUsage } from '@metro-labs/client/api/gateway-usage';
import type { OrgModelConnection, OrgModels } from '@metro-labs/client/api/org-models';
import { providerInfo } from '@metro-labs/client/api/providers';
import { routeHash } from '@metro-labs/client/route';
import { ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { Icon, type IconName } from '../Icon.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Group, Groups, WidePage } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { useRouteLine } from './RouteLine.js';
import { GatewayHeader } from './GatewayHeader.js';
import { GatewayUsage, USAGE_NOTE } from './GatewayUsage.js';
import { TabRoot } from '../shell/TabRoot.js';
import { routeUsers } from '../model-view.js';
import { OpenRouterNote, useOpenRouterReturn } from './OpenRouterReturn.js';
import { callWords, connectionName } from '../../lib/gateway-usage.js';
import { accountLine, agentsWord } from '../../lib/model-words.js';
import { useOrgModelsQuery } from '../../lib/model-queries.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { go } from '../../lib/nav.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const ICON = 24;

const styles = StyleSheet.create({ mark: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' } });

const USAGE_LINE = 'Spend and model calls through gateway.metro.box';
const NO_ACCOUNT = 'No account yet. Add a Claude subscription, ChatGPT, Gemini, OpenRouter, Routeway, an Anthropic key or Amazon Bedrock.';
const COUNT_PENDING = 60;
const ACCOUNTS_PENDING = [
  { title: 84, subtitle: 236, value: 40 },
  { title: 72, subtitle: 184, value: 32 },
  { title: 96, subtitle: 212, value: 48 },
] as const;

function MarkFrame({ children }: { children: ReactNode }): ReactNode {
  return <View style={styles.mark}>{children}</View>;
}

function RouteMark({ icon = 'route' }: { icon?: IconName }): ReactNode {
  const palette = useKitPalette();
  return (
    <MarkFrame>
      <Icon name={icon} size={ICON} color={palette.link} />
    </MarkFrame>
  );
}

function AccountMark({ connection }: { connection: OrgModelConnection }): ReactNode {
  return (
    <MarkFrame>
      <ProviderLogo provider={providerInfo(connection.provider)} size={ICON} />
    </MarkFrame>
  );
}

interface AgentCount {
  count: number | null;
  pending: boolean;
}

function useDefaultCount(list: OrgModels): AgentCount {
  const { data, error } = useServersQuery();
  if (data !== undefined) return { count: routeUsers(data, list).shared.length, pending: false };
  return { count: null, pending: error === null };
}

const usedWords = (used: Pick<ConnectionUsage, 'calls' | 'unpriced'>): string => (used.unpriced > 0 ? `${callWords(used.calls)} · not all priced` : callWords(used.calls));

function AccountRow({ connection, used }: { connection: OrgModelConnection; used?: ConnectionUsage }): ReactNode {
  const line = accountLine(connection);
  const subtitle = used === undefined || line.bad ? line.text : `${line.text} · ${usedWords(used)}`;
  return (
    <Item title={connection.label} subtitle={subtitle} compact subtitleTone={line.bad ? 'danger' : 'secondary'} value={used === undefined ? undefined : dollarsWords(used.spendMicros)}
      leading={<AccountMark connection={connection} />} href={routeHash({ kind: 'org-model', id: connection.id })} />
  );
}

function GoneAccountRow({ used }: { used: ConnectionUsage }): ReactNode {
  return <Item title={connectionName(used)} subtitle={usedWords(used)} compact value={dollarsWords(used.spendMicros)} leading={<MarkFrame>{null}</MarkFrame>} chevron={false} />;
}

function UsageItem(): ReactNode {
  return <Item title="Usage" subtitle={USAGE_LINE} leading={<RouteMark icon="chart" />} href={routeHash({ kind: 'org-usage' })} />;
}

function DefaultRouteItem({ line, linePending, agents }: { line: string; linePending: boolean; agents: AgentCount }): ReactNode {
  return (
    <Item title="Default route" subtitle={line} subtitlePending={linePending} leading={<RouteMark />} value={agents.count === null ? undefined : agentsWord(agents.count)}
      trailing={agents.pending ? <SkeletonText size="md" width={COUNT_PENDING} /> : undefined} chevron href={routeHash({ kind: 'org-route' })} />
  );
}

function Pages({ list }: { list: OrgModels }): ReactNode {
  const agents = useDefaultCount(list);
  const route = useRouteLine(list, list.default);
  return (
    <Group>
      <UsageItem />
      <DefaultRouteItem line={route.text} linePending={route.pending} agents={agents} />
    </Group>
  );
}

function PagesSkeleton(): ReactNode {
  return (
    <Group>
      <UsageItem />
      <DefaultRouteItem line="" linePending agents={{ count: null, pending: true }} />
    </Group>
  );
}

function AccountsGroup({ note, children }: { note?: string; children: ReactNode }): ReactNode {
  return (
    <Group label="Accounts" note={note}>
      {children}
    </Group>
  );
}

function Accounts({ list, usage = null }: { list: OrgModels; usage?: ModelUsage | null }): ReactNode {
  const used = new Map((usage?.connections ?? []).filter((row) => row.calls > 0).map((row) => [row.connection, row]));
  const gone = [...used.values()].filter((row) => !list.connections.some((c) => c.id === row.connection));
  return (
    <AccountsGroup note={list.connections.length === 0 && gone.length === 0 ? NO_ACCOUNT : undefined}>
      {list.connections.map((c) => <AccountRow key={c.id} connection={c} used={used.get(c.id)} />)}
      {gone.map((row) => <GoneAccountRow key={row.connection} used={row} />)}
    </AccountsGroup>
  );
}

function AccountsSkeleton({ values = false }: { values?: boolean }): ReactNode {
  const mark = (
    <MarkFrame>
      <ConnectorFaviconSkeleton size={ICON} />
    </MarkFrame>
  );
  return (
    <AccountsGroup>
      {ACCOUNTS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={values ? row.value : undefined} leading={mark} chevron />)}
    </AccountsGroup>
  );
}

function useList(): { list: OrgModels | undefined; failure: ReactNode } {
  const { data, error, refetch } = useOrgModelsQuery();
  if (error !== null) return { list: undefined, failure: gatewayRefused(error) ? <GatewayNotShared /> : <ErrorState title="Could not load the models" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> };
  return { list: data, failure: null };
}

function Sections({ pages, accounts }: { pages: ReactNode; accounts: ReactNode }): ReactNode {
  return (
    <Column gap={40}>
      {pages}
      {accounts}
    </Column>
  );
}

function Body(): ReactNode {
  const { list, failure } = useList();
  const back = useOpenRouterReturn();
  if (failure !== null) return failure;
  return (
    <Column gap={24}>
      <OpenRouterNote back={back} />
      {list === undefined ? (
        <Sections pages={<PagesSkeleton />} accounts={<Skeleton><AccountsSkeleton /></Skeleton>} />
      ) : (
        <Sections pages={<Pages list={list} />} accounts={<Accounts list={list} />} />
      )}
    </Column>
  );
}

function HomeAccounts({ usage }: { usage: ModelUsage | null | undefined }): ReactNode {
  const { list, failure } = useList();
  if (failure !== null) return failure;
  if (list !== undefined && usage !== undefined) return <Accounts list={list} usage={usage} />;
  return (
    <Skeleton>
      <AccountsSkeleton values />
    </Skeleton>
  );
}

function AddAccount(): ReactNode {
  return <RoundButton label="Add an account" icon="plus" onPress={() => { go({ kind: 'org-model-add' }); }} />;
}

function useAdmin(): boolean {
  return useOrgModelsQuery().data?.admin === true;
}

export function ModelList(): ReactNode {
  const scope = useConnectorScope();
  const admin = useAdmin();
  useDocumentTitle('Gateway');
  return (
    <TabRoot title="Gateway" action={admin ? <AddAccount /> : undefined}>
      <Body key={scope} />
    </TabRoot>
  );
}

function HomeBody(): ReactNode {
  const back = useOpenRouterReturn();
  return (
    <>
      <OpenRouterNote back={back} />
      <GatewayUsage agent={null} accounts={(usage) => <HomeAccounts usage={usage} />} />
    </>
  );
}

export function GatewayHome(): ReactNode {
  const scope = useConnectorScope();
  const admin = useAdmin();
  useDocumentTitle('Gateway');
  return (
    <WidePage.Provider value>
      <Groups>
        <GatewayHeader tab="accounts" title="Gateway" subtitle={USAGE_NOTE} action={admin ? <AddAccount /> : undefined} />
        <HomeBody key={scope} />
      </Groups>
    </WidePage.Provider>
  );
}
