import { type ReactNode } from 'react';
import { activeAccount } from '@metro-labs/client/auth/account';
import { currentServer } from '@metro-labs/client/auth/daemon';
import type { OrgConnector } from '@metro-labs/client/api/org-connectors';
import { routeHash } from '@metro-labs/client/route';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { TextLink } from '../TextLink.js';
import { ErrorState } from '../ui/ErrorState.js';
import { PageTitleSkeleton } from '../ui/PageHeader.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { AgentRules, AgentSubtitleSkeleton, ResetRules, ResetRulesSkeleton, RulesSkeleton, agentSubtitle } from './AgentRules.js';
import { useAgentBox } from './ConnectorEvents.js';
import { ConnectorSummary, ConnectorSummarySkeleton } from './ConnectorSummary.js';
import { useAgentName } from '../../lib/agent-hooks.js';
import type { AgentTabId } from '../../lib/agent-tabs.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope, useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

interface PageProps {
  project: string;
  id: string;
  remote?: boolean;
}

const NAME = 'Connector';
const NAME_CRUMB_PENDING = 64;
const TITLE_PENDING = 110;

const tabOf = (remote: boolean): AgentTabId => (remote ? 'home' : 'tools');

const openLabel = (name: string): string => `Open ${name} in Connectors`;

function Waiting({ project, remote, children }: { project: string; remote: boolean; children: ReactNode }): ReactNode {
  return (
    <AgentDeepPage project={project} tab={tabOf(remote)} trail={[{ label: NAME }]}>
      {children}
    </AgentDeepPage>
  );
}

function Loading({ project, remote }: { project: string; remote: boolean }): ReactNode {
  const name = useAgentName();
  const admin = activeAccount()?.role === 'admin';
  const reset = admin ? <ResetRulesSkeleton connector={undefined} agentId={currentServer()?.id ?? project} /> : undefined;
  return (
    <AgentDeepPage project={project} tab={tabOf(remote)} trail={[{ label: NAME, pending: NAME_CRUMB_PENDING }]} title={<PageTitleSkeleton width={TITLE_PENDING} />} action={reset}
      subtitle={<AgentSubtitleSkeleton connector={{ name: NAME }} name={name} />} leading={<ConnectorFaviconSkeleton size={AVATAR_SIZE.header} />} summary={<ConnectorSummarySkeleton />}>
      <RulesSkeleton admin={admin} />
      <Skeleton>
        <SkeletonText size="md" sample={openLabel(NAME)} />
      </Skeleton>
    </AgentDeepPage>
  );
}

function Page({ project, connector, admin, remote }: { project: string; connector: OrgConnector; admin: boolean; remote: boolean }): ReactNode {
  const name = useAgentName();
  const agentId = currentServer()?.id ?? project;
  const box = useAgentBox(currentServer()?.host ?? null, remote);
  return (
    <AgentDeepPage project={project} tab={tabOf(remote)} trail={[{ label: connector.name }]} title={connector.name} subtitle={agentSubtitle(connector, name)}
      leading={<ConnectorFavicon name={connector.name} url={connector.url} size={AVATAR_SIZE.header} />} action={admin ? <ResetRules connector={connector} agentId={agentId} /> : undefined}
      summary={<ConnectorSummary connector={connector} agentId={agentId} name={name} remote={remote} />}>
      <AgentRules connector={connector} agentId={agentId} name={name} admin={admin} box={box} onRemoved={() => { go({ kind: 'tools', project }); }} />
      <TextLink to={routeHash({ kind: 'org-connector', id: connector.id })}>{openLabel(connector.name)}</TextLink>
    </AgentDeepPage>
  );
}

function Body({ project, id, remote = false }: PageProps): ReactNode {
  const { data, error, refetch } = useOrgConnectorsQuery();
  const connector = data?.connectors.find((row) => row.id === id);
  useDocumentTitle(connector?.name ?? NAME);
  if (data === undefined && error !== null)
    return <Waiting project={project} remote={remote}><ErrorState title="Could not load this connector" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /></Waiting>;
  if (data === undefined) return <Loading project={project} remote={remote} />;
  if (connector === undefined)
    return <Waiting project={project} remote={remote}><StateBlock icon="plug" title="This connector is gone" text="It is not in this organization any more." action={{ label: 'Back to Connectors', onPress: () => { go({ kind: 'tools', project }); } }} /></Waiting>;
  return <Page project={project} connector={connector} admin={data.admin} remote={remote} />;
}

export function AgentConnectorPage(props: PageProps): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${props.id}`} {...props} />;
}
