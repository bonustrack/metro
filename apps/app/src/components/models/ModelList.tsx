import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { OrgModelConnection, OrgModels } from '@metro-labs/client/api/org-models';
import { providerInfo } from '@metro-labs/client/api/providers';
import { routeHash } from '@metro-labs/client/route';
import { Icon, type IconName } from '../Icon.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { Group, Groups, WidePage } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { useRouteLine } from './RouteLine.js';
import { GatewayHeader } from './GatewayHeader.js';
import { GatewayUsage, USAGE_NOTE } from './GatewayUsage.js';
import { TabRoot } from '../shell/TabRoot.js';
import { routeUsers } from '../model-view.js';
import { OpenRouterNote, useOpenRouterReturn } from './OpenRouterReturn.js';
import { technicalLine } from '../../lib/agent-line.js';
import { accountLine, agentsWord } from '../../lib/model-words.js';
import { useOrgModelsQuery } from '../../lib/model-queries.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';
import { go } from '../../lib/nav.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const ICON = 24;

const styles = StyleSheet.create({ mark: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' } });

const USAGE_LINE = 'Spend and model calls through gateway.metro.box';
const NO_ACCOUNT = 'No account yet. Add a Claude subscription, ChatGPT, Gemini, OpenRouter, Routeway, an Anthropic key or Amazon Bedrock.';

function RouteMark({ icon = 'route' }: { icon?: IconName }): ReactNode {
  const palette = useKitPalette();
  return (
    <View style={styles.mark}>
      <Icon name={icon} size={ICON} color={palette.link} />
    </View>
  );
}

function AccountMark({ connection }: { connection: OrgModelConnection }): ReactNode {
  return (
    <View style={styles.mark}>
      <ProviderLogo provider={providerInfo(connection.provider)} size={ICON} />
    </View>
  );
}

function useDefaultCount(list: OrgModels): number | null {
  const { data } = useServersQuery();
  return data === undefined ? null : routeUsers(data, list).shared.length;
}

function AccountRow({ connection }: { connection: OrgModelConnection }): ReactNode {
  const technical = useTechnicalDetails();
  const line = accountLine(connection);
  const detail = technical ? technicalLine([connection.provider, connection.id]) : undefined;
  return (
    <Item title={connection.label} subtitle={line.text} subtitleTone={line.bad ? 'danger' : 'secondary'} detail={detail} leading={<AccountMark connection={connection} />}
      href={routeHash({ kind: 'org-model', id: connection.id })} />
  );
}

function Pages({ list }: { list: OrgModels }): ReactNode {
  const count = useDefaultCount(list);
  const route = useRouteLine(list, list.default);
  return (
    <Group>
      <Item title="Usage" subtitle={USAGE_LINE} leading={<RouteMark icon="chart" />} href={routeHash({ kind: 'org-usage' })} />
      <Item title="Default route" subtitle={route.text} subtitlePending={route.pending} leading={<RouteMark />} value={count === null ? undefined : agentsWord(count)} href={routeHash({ kind: 'org-route' })} />
    </Group>
  );
}

function Accounts({ list }: { list: OrgModels }): ReactNode {
  return (
    <Group label="Accounts" note={list.connections.length === 0 ? NO_ACCOUNT : undefined}>
      {list.connections.map((c) => <AccountRow key={c.id} connection={c} />)}
    </Group>
  );
}

function useList(): { list: OrgModels | undefined; failure: ReactNode } {
  const { data, error, refetch } = useOrgModelsQuery();
  if (error !== null) return { list: undefined, failure: gatewayRefused(error) ? <GatewayNotShared /> : <ErrorState title="Could not load the models" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> };
  return { list: data, failure: data === undefined ? <RowsSkeleton rows={3} trailing={false} /> : null };
}

function Body(): ReactNode {
  const { list, failure } = useList();
  const back = useOpenRouterReturn();
  if (list === undefined) return failure;
  return (
    <Column gap={24}>
      <OpenRouterNote back={back} />
      <Column gap={40}>
        <Pages list={list} />
        <Accounts list={list} />
      </Column>
    </Column>
  );
}

function HomeAccounts(): ReactNode {
  const { list, failure } = useList();
  return list === undefined ? failure : <Accounts list={list} />;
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
      <GatewayUsage agent={null} after={<HomeAccounts />} />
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
