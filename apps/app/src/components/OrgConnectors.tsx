import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { connectorHost, connectorLabel } from '@metro-labs/client/api/connectors';
import type { OrgConnector } from '@metro-labs/client/api/org-connectors';
import { routeHash } from '@metro-labs/client/route';
import { ConnectorFavicon } from './ConnectorFavicon.js';
import { ErrorState } from './ui/ErrorState.js';
import { RoundButton } from './ui/RoundButton.js';
import { RowsSkeleton } from './ui/RowsSkeleton.js';
import { connectorLine, orgConnectorStatus } from './org-connector-status.js';
import { Group, Groups } from './ui/Group.js';
import { ActivityLink } from './activity/ActivityHome.js';
import { CallStats } from './activity/CallStats.js';
import { Item } from './ui/Item.js';
import { StateBlock } from './ui/StateBlock.js';
import { SectionTabs } from './shell/SectionHeader.js';
import { TabRoot } from './shell/TabRoot.js';
import { technicalLine } from '../lib/agent-line.js';
import { useIsNarrow } from '../lib/media.js';
import { queryError } from '../lib/queries.js';
import { CONNECTORS_TABS } from '../lib/section-tabs.js';
import { useConnectorScope, useOrgConnectorsQuery } from '../lib/org-connector-queries.js';
import { useTechnicalDetails } from '../lib/technical.js';
import { useDocumentTitle } from '../lib/title.js';
import { go } from '../lib/nav.js';
import { NotShared } from './people/NotShared.js';

const MEMBER_NOTE = 'Only an admin of the organization can add or change connectors.';
const EMPTY = 'Connectors give agents tools, like a calendar, Notion or GitHub.';
const ICON = 32;

function ConnectorRow({ connector, peers }: { connector: OrgConnector; peers: OrgConnector[] }): ReactNode {
  const technical = useTechnicalDetails();
  const status = orgConnectorStatus(connector);
  const detail = technical ? technicalLine([connectorHost(connector.url), connector.id]) : undefined;
  return (
    <Item title={connectorLabel(connector, peers)} subtitle={connectorLine(connector)} subtitleTone={status.bad ? 'danger' : 'secondary'} detail={detail}
      leading={<ConnectorFavicon name={connector.name} url={connector.url} size={ICON} />} href={routeHash({ kind: 'org-connector', id: connector.id })} />
  );
}

const addConnector = (): void => { go({ kind: 'org-connector-new' }); };

function AddConnector(): ReactNode {
  return <RoundButton label="Add a connector" icon="plus" onPress={addConnector} />;
}

function NoConnectors({ admin }: { admin: boolean }): ReactNode {
  return <StateBlock icon="plug" title="No connector yet" text={EMPTY} action={admin ? { label: 'Add a connector', primary: true, onPress: addConnector } : undefined} />;
}

function Body(): ReactNode {
  const { data, error, refetch } = useOrgConnectorsQuery();
  const narrow = useIsNarrow();
  if (error !== null) return <ErrorState title="Could not load the connectors" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <RowsSkeleton rows={3} trailing={false} />;
  const note = data.admin ? undefined : MEMBER_NOTE;
  if (data.connectors.length === 0 && !data.admin) return <NotShared icon="plug" />;
  if (data.connectors.length === 0)
    return (
      <Column gap={16}>
        <NoConnectors admin={data.admin} />
        {note === undefined ? null : <Text size="xs" color="secondary">{note}</Text>}
      </Column>
    );
  const rows = data.connectors.map((c) => <ConnectorRow key={c.id} connector={c} peers={data.connectors} />);
  if (narrow) return <Group note={note}>{rows}</Group>;
  return (
    <Groups>
      <CallStats agent={null} />
      <Group label="Connectors" note={note}>{rows}</Group>
    </Groups>
  );
}

function useAdmin(): boolean {
  const { data } = useOrgConnectorsQuery();
  return data === undefined || data.admin;
}

export function OrgConnectorList(): ReactNode {
  const scope = useConnectorScope();
  const admin = useAdmin();
  const narrow = useIsNarrow();
  useDocumentTitle('Connectors');
  return (
    <TabRoot title="Connectors" action={admin ? <AddConnector /> : undefined} tabs={<SectionTabs tabs={CONNECTORS_TABS} tab="connectors" />}>
      <Groups>
        <Body key={scope} />
        {narrow ? <ActivityLink /> : null}
      </Groups>
    </TabRoot>
  );
}
