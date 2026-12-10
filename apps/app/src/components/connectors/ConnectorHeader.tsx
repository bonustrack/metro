import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Tabs } from '@stage-labs/kit/react-native/tabs';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { connectorHost } from '@metro-labs/client/api/connectors';
import { renameOrgConnector, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { orgConnectorStatus } from '../org-connector-status.js';
import { EditableTitle, EditableTitleSkeleton } from '../ui/EditableTitle.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { PageHeader, type Crumb } from '../ui/PageHeader.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { side } from '../ui/edges.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { go } from '../../lib/nav.js';
import { refreshOrgConnectors, useOrgConnectorToolsQuery } from '../../lib/org-connector-queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { optionTabs } from '../../lib/option-tabs.js';

export type ConnectorTabId = 'tools' | 'agents' | 'settings';

const TABS: { value: ConnectorTabId; label: string }[] = [
  { value: 'tools', label: 'Tools' },
  { value: 'agents', label: 'Access' },
  { value: 'settings', label: 'Settings' },
];

const NAME_STAND_IN = 'Connector';
const STATUS_STAND_IN = 'Signed in';
const HOST_STAND_IN = 'mcp.example.com';
const NAME_CRUMB_PENDING = 64;
const NAME_PENDING = 110;
const SUBTITLE_LINES = 2;
const SEPARATOR = ' · ';
const TOOLS_SAMPLE = 12;

const toolCount = (count: number): string => `${String(count)} ${count === 1 ? 'tool' : 'tools'}`;

const hostOf = (connector: OrgConnector, technical: boolean): string | null => (technical ? connectorHost(connector.url) : null);

function SubtitleSkeleton({ status, host }: { status: string; host: string | null }): ReactNode {
  const sample = [status, toolCount(TOOLS_SAMPLE), host].filter((part) => part !== null).join(SEPARATOR);
  return <SkeletonText size="xs" sample={sample} numberOfLines={SUBTITLE_LINES} />;
}

function Subtitle({ connector }: { connector: OrgConnector }): ReactNode {
  const technical = useTechnicalDetails();
  const tools = useOrgConnectorToolsQuery(connector);
  const status = orgConnectorStatus(connector);
  const host = hostOf(connector, technical);
  if (tools.isPending && tools.fetchStatus !== 'idle') return <SubtitleSkeleton status={status.text} host={host} />;
  const tone = status.bad ? 'danger' : connector.auth === 'oauth' ? 'success' : 'secondary';
  const rest = [tools.data === undefined ? null : toolCount(tools.data.length), host].filter((part) => part !== null);
  return (
    <Text size="xs" color="secondary" numberOfLines={SUBTITLE_LINES}>
      <Text size="xs" color={tone}>{status.text}</Text>
      {rest.map((part) => `${SEPARATOR}${part}`).join('')}
    </Text>
  );
}

function ConnectorTabs({ id, tab }: { id: string; tab: ConnectorTabId }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column border={{ bottom: side(palette.border) }}>
      <Row>
        <Tabs
          variant="underline"
          {...optionTabs(TABS, tab, (next) => {
            go({ kind: 'org-connector', id, ...(next === 'tools' ? {} : { tab: next }) });
          })}
        />
      </Row>
    </Column>
  );
}

interface FrameProps {
  id: string;
  tab: ConnectorTabId;
  action?: ReactNode;
}

interface FaceProps {
  crumbs: Crumb[] | undefined;
  title: ReactNode;
  subtitle: ReactNode;
  leading: ReactNode;
}

function HeaderFrame({ id, tab, action, ...face }: FrameProps & FaceProps): ReactNode {
  return <PageHeader {...face} action={action} tabs={<ConnectorTabs id={id} tab={tab} />} />;
}

function Favicon({ connector }: { connector: OrgConnector }): ReactNode {
  return <ConnectorFavicon name={connector.name} url={connector.url} size={AVATAR_SIZE.header} />;
}

export function ConnectorHeader({ connector, tab, action, admin }: { connector: OrgConnector; tab: ConnectorTabId; action?: ReactNode; admin: boolean }): ReactNode {
  const client = useQueryClient();
  const crumbs = useSectionCrumbs('connectors', connector.name);
  const rename = async (name: string): Promise<void> => {
    await renameOrgConnector(connector.id, name);
    await refreshOrgConnectors(client);
  };
  return (
    <HeaderFrame id={connector.id} tab={tab} action={action} crumbs={crumbs} subtitle={<Subtitle connector={connector} />} leading={<Favicon connector={connector} />}
      title={<EditableTitle value={connector.name} label={`Rename ${connector.name}`} {...(admin ? { onRename: rename } : {})} />} />
  );
}

function KnownHeaderSkeleton({ connector, ...frame }: FrameProps & { connector: OrgConnector }): ReactNode {
  const technical = useTechnicalDetails();
  const crumbs = useSectionCrumbs('connectors', connector.name);
  return (
    <HeaderFrame {...frame} crumbs={crumbs} title={<EditableTitle value={connector.name} label={`Rename ${connector.name}`} />} leading={<Favicon connector={connector} />}
      subtitle={<SubtitleSkeleton status={orgConnectorStatus(connector).text} host={hostOf(connector, technical)} />} />
  );
}

export function ConnectorHeaderSkeleton({ connector, ...frame }: FrameProps & { connector?: OrgConnector | undefined }): ReactNode {
  const technical = useTechnicalDetails();
  const crumbs = useSectionCrumbs('connectors', NAME_STAND_IN)?.map((crumb) => (crumb.href === undefined ? { ...crumb, pending: NAME_CRUMB_PENDING } : crumb));
  if (connector !== undefined) return <KnownHeaderSkeleton {...frame} connector={connector} />;
  return (
    <HeaderFrame {...frame} crumbs={crumbs} title={<EditableTitleSkeleton width={NAME_PENDING} />} leading={<ConnectorFaviconSkeleton size={AVATAR_SIZE.header} />}
      subtitle={<SubtitleSkeleton status={STATUS_STAND_IN} host={technical ? HOST_STAND_IN : null} />} />
  );
}
