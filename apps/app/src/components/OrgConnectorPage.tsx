import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { completeOrgConnectorSignIn, orgConnectorReturnWaiting, setOrgConnectorPolicy, takeOrgConnectorReturn, type OrgConnector, type OrgConnectors } from '@metro-labs/client/api/org-connectors';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import { isRemote, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import type { ConnectorTab } from '@metro-labs/client/selection';
import { AgentFace, AgentFaceSkeleton } from './connectors/AgentFace.js';
import { AgentRules, AgentSubtitleSkeleton, ResetRules, ResetRulesSkeleton, RulesSkeleton, agentSubtitle } from './connectors/AgentRules.js';
import { useAgentBox } from './connectors/ConnectorEvents.js';
import { useAddAgent, ConnectorAgents, ConnectorAgentsSkeleton } from './connectors/ConnectorAgents.js';
import { ConnectButton } from './connectors/ConnectButton.js';
import { ConnectorHeader, ConnectorHeaderSkeleton, type ConnectorTabId } from './connectors/ConnectorHeader.js';
import { ConnectorMenu } from './connectors/ConnectorMenu.js';
import { ConnectorSummary, ConnectorSummarySkeleton } from './connectors/ConnectorSummary.js';
import { ButtonSkeleton, ConnectorSettings, ConnectorSettingsSkeleton } from './connectors/ConnectorSettings.js';
import { ToolExplorer, ToolExplorerSkeleton, type NamedPolicy } from './connectors/ToolExplorer.js';
import { People, PeopleSkeleton } from './people/People.js';
import { ErrorState } from './ui/ErrorState.js';
import { Groups } from './ui/Group.js';
import { PageHeader, PageTitleSkeleton, type Crumb } from './ui/PageHeader.js';
import { RoundButton } from './ui/RoundButton.js';
import { SkeletonBlock } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { AVATAR_SIZE, ROUND_BUTTON_SIZE } from './ui/sizes.js';
import { useAgentRows } from '../lib/agent-rows.js';
import { initialOrgConnectorReturnWaiting, takeInitialOrgConnectorReturn } from '../lib/location.js';
import { logError } from '../lib/log.js';
import { go } from '../lib/nav.js';
import { refreshOrgConnectors, useConnectorScope, useOrgConnectorsQuery } from '../lib/org-connector-queries.js';
import { queryError, useServersQuery } from '../lib/queries.js';
import { useDocumentTitle } from '../lib/title.js';

interface Outcome {
  busy: boolean;
  note: string | null;
  error: string | null;
}

const NAME = 'Connector';
const AGENT = 'Agent';
const NAME_CRUMB_PENDING = 64;
const AGENT_CRUMB_PENDING = 40;
const AGENT_PENDING = 64;
const CONNECTED = 'Connected';

const returnWaiting = (): boolean => initialOrgConnectorReturnWaiting() || orgConnectorReturnWaiting();

const sessionAdmin = (): boolean => activeAccount()?.role === 'admin';

function useSignInReturn(onDone: () => Promise<void>): Outcome {
  const [outcome, setOutcome] = useState<Outcome>(() => ({ busy: returnWaiting(), note: null, error: null }));
  const taken = useRef(false);
  useEffect(() => {
    const back = takeInitialOrgConnectorReturn() ?? takeOrgConnectorReturn();
    if (back === null) {
      if (!taken.current) setOutcome((now) => (now.busy ? { ...now, busy: false } : now));
      return;
    }
    taken.current = true;
    if (back.kind === 'error') {
      setOutcome({ busy: false, note: null, error: back.error });
      return;
    }
    setOutcome({ busy: true, note: null, error: null });
    completeOrgConnectorSignIn(back.handoff)
      .then(async () => {
        await onDone().catch(logError('org-connector'));
        setOutcome({ busy: false, note: 'Signed in. Agents use the new sign-in from now on.', error: null });
      })
      .catch((err: unknown) => {
        setOutcome({ busy: false, note: null, error: queryError(err, 'The sign-in did not finish.') });
      });
  }, [onDone]);
  return outcome;
}

interface ActionShape {
  add: boolean;
  connect: boolean;
}

function RoundSkeleton(): ReactNode {
  return <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} />;
}

function ActionSkeleton({ add, connect }: ActionShape): ReactNode {
  return (
    <>
      {add ? <RoundSkeleton /> : null}
      {connect ? <ButtonSkeleton label={CONNECTED} /> : null}
      <RoundSkeleton />
    </>
  );
}

function returnShape(tab: ConnectorTabId, connector: OrgConnector | undefined, admin: boolean): ActionShape {
  return { add: admin && tab === 'agents', connect: admin && (connector?.auth ?? 'oauth') === 'oauth' };
}

interface TabSkeletonProps {
  tab: ConnectorTabId;
  connector: OrgConnector | undefined;
  admin: boolean;
}

function TabSkeleton({ tab, connector, admin }: TabSkeletonProps): ReactNode {
  if (tab === 'agents')
    return (
      <>
        <ConnectorAgentsSkeleton connector={connector} />
        {admin ? <PeopleSkeleton kind="connector" /> : null}
      </>
    );
  if (tab === 'settings') return <ConnectorSettingsSkeleton connector={connector} admin={admin} />;
  return <ToolExplorerSkeleton editable={admin} scope={connector === undefined ? undefined : { policy: connector.policy }} />;
}

interface TabbedSkeletonProps {
  id: string;
  tab: ConnectorTabId | undefined;
  action: ActionShape;
  admin: boolean;
  connector?: OrgConnector | undefined;
  note?: ReactNode;
}

function TabbedSkeleton({ id, tab = 'tools', action, connector, admin, note }: TabbedSkeletonProps): ReactNode {
  return (
    <Groups>
      <ConnectorHeaderSkeleton id={id} tab={tab} action={<ActionSkeleton {...action} />} connector={connector} />
      {note}
      <TabSkeleton tab={tab} connector={connector} admin={admin} />
    </Groups>
  );
}

const afterSignIn = (row: OrgConnector): OrgConnector => (row.auth === 'oauth' ? { ...row, signIn: 'connected' } : row);

function Finishing({ id, tab = 'tools', known }: { id: string; tab: ConnectorTabId | undefined; known: OrgConnectors | undefined }): ReactNode {
  const listed = known?.connectors.find((row) => row.id === id);
  const connector = listed === undefined ? undefined : afterSignIn(listed);
  const admin = known?.admin ?? sessionAdmin();
  const note = <Text size="md" color="secondary">Finishing the sign-in…</Text>;
  return <TabbedSkeleton id={id} tab={tab} action={returnShape(tab, connector, admin)} connector={connector} admin={admin} note={note} />;
}

function Notes({ outcome }: { outcome: Outcome }): ReactNode {
  return (
    <>
      {outcome.note === null ? null : <Text size="md" color="secondary">{outcome.note}</Text>}
      {outcome.error === null ? null : <Text size="md" color="danger">{outcome.error}</Text>}
    </>
  );
}

function useNamedAgents(connector: OrgConnector): NamedPolicy[] {
  const servers = useServersQuery().data ?? [];
  return connector.agents.map((agent) => {
    const server = servers.find((row) => row.id === agent.id);
    return { id: agent.id, name: server === undefined ? agent.id : serverLabel(server), policy: agent.policy };
  });
}

function OrganizationTools({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const client = useQueryClient();
  const agents = useNamedAgents(connector);
  const save = async (next: ToolPolicy): Promise<void> => {
    await setOrgConnectorPolicy(connector.id, next);
    await refreshOrgConnectors(client);
  };
  return <ToolExplorer connector={connector} scope={{ policy: connector.policy }} editable={admin} save={save} agents={agents} />;
}

function TabbedPage({ connector, admin, tab = 'tools', outcome }: { connector: OrgConnector; admin: boolean; tab: ConnectorTabId | undefined; outcome: Outcome }): ReactNode {
  const adding = useAddAgent(connector);
  const add = admin ? <RoundButton label="Add an agent" icon="plus" onPress={adding.open} /> : undefined;
  return (
    <Groups>
      <ConnectorHeader connector={connector} tab={tab} admin={admin} action={<>{tab === 'agents' ? add : null}<ConnectButton connector={connector} admin={admin} /><ConnectorMenu connector={connector} admin={admin} /></>} />
      <Notes outcome={outcome} />
      {tab === 'tools' ? <OrganizationTools connector={connector} admin={admin} /> : null}
      {tab === 'agents' ? <ConnectorAgents connector={connector} admin={admin} /> : null}
      {tab === 'agents' && admin ? <People item={{ kind: 'connector', id: connector.id }} name={connector.name} /> : null}
      {tab === 'settings' ? <ConnectorSettings connector={connector} admin={admin} /> : null}
      {adding.modal}
    </Groups>
  );
}

const openAccess = (id: string): void => {
  go({ kind: 'org-connector', id, tab: 'agents' });
};

function agentCrumbs(id: string, connector: Crumb, agent: Crumb): Crumb[] {
  return [{ label: 'Connectors', href: routeHash({ kind: 'org-connectors' }) }, { ...connector, href: routeHash({ kind: 'org-connector', id, tab: 'agents' }) }, agent];
}

interface AgentSkeletonProps {
  id: string;
  agentId: string;
  admin: boolean;
  connector?: OrgConnector | undefined;
}

function AgentHeadSkeleton({ id, agentId, admin, connector }: AgentSkeletonProps): ReactNode {
  const crumb: Crumb = connector === undefined ? { label: NAME, pending: NAME_CRUMB_PENDING } : { label: connector.name };
  const held = connector === undefined || connector.agents.some((agent) => agent.id === agentId);
  const reset = admin ? <ResetRulesSkeleton connector={connector} agentId={agentId} /> : undefined;
  return (
    <Column>
      <PageHeader crumbs={agentCrumbs(id, crumb, { label: AGENT, pending: AGENT_CRUMB_PENDING })} title={<PageTitleSkeleton width={AGENT_PENDING} />}
        subtitle={<AgentSubtitleSkeleton connector={connector ?? { name: NAME }} name={AGENT} />} leading={<AgentFaceSkeleton size={AVATAR_SIZE.header} />} action={reset} />
      <ConnectorSummarySkeleton held={held} />
    </Column>
  );
}

function AgentPageSkeleton({ id, agentId, admin }: AgentSkeletonProps): ReactNode {
  return (
    <Groups>
      <AgentHeadSkeleton id={id} agentId={agentId} admin={admin} />
      <RulesSkeleton admin={admin} />
    </Groups>
  );
}

interface HeadProps {
  connector: OrgConnector;
  agentId: string;
  admin: boolean;
  server: Server;
  remote: boolean;
}

function AgentHead({ connector, agentId, admin, server, remote }: HeadProps): ReactNode {
  const [row] = useAgentRows([server]);
  const name = serverLabel(server);
  return (
    <Column>
      <PageHeader crumbs={agentCrumbs(connector.id, { label: connector.name }, { label: name })} title={name} subtitle={agentSubtitle(connector, name)}
        leading={<AgentFace server={server} dot={row?.line.dot ?? null} size={AVATAR_SIZE.header} />} action={admin ? <ResetRules connector={connector} agentId={agentId} /> : undefined} />
      <ConnectorSummary connector={connector} agentId={agentId} name={name} remote={remote} />
    </Column>
  );
}

const listing = (servers: UseQueryResult<Server[]>): boolean => servers.error === null && (servers.data === undefined || (servers.isStale && !servers.isFetchedAfterMount));

function NoAgent({ connector, servers }: { connector: OrgConnector; servers: UseQueryResult<Server[]> }): ReactNode {
  if (servers.error !== null) return <ErrorState title="Could not load this agent" text={queryError(servers.error, 'Metro did not answer.')} onRetry={servers.refetch} />;
  return <StateBlock icon="robot" title="This agent is gone" text="It is not in this organization any more." action={{ label: `Back to ${connector.name}`, onPress: () => { openAccess(connector.id); } }} />;
}

interface AgentPageProps {
  connector: OrgConnector;
  agentId: string;
  admin: boolean;
}

function AgentPage({ connector, agentId, admin }: AgentPageProps): ReactNode {
  const servers = useServersQuery();
  const server = servers.data?.find((row) => row.id === agentId);
  const remote = server !== undefined && isRemote(server);
  const box = useAgentBox(server?.host, remote);
  if (server === undefined && !listing(servers)) return <NoAgent connector={connector} servers={servers} />;
  return (
    <Groups>
      {server === undefined ? <AgentHeadSkeleton id={connector.id} agentId={agentId} admin={admin} connector={connector} /> : <AgentHead connector={connector} agentId={agentId} admin={admin} server={server} remote={remote} />}
      <AgentRules connector={connector} agentId={agentId} name={server === undefined ? null : serverLabel(server)} admin={admin} box={box} onRemoved={() => { openAccess(connector.id); }} />
    </Groups>
  );
}

interface PageProps {
  id: string;
  tab?: ConnectorTab;
  agent?: string;
}

function PageSkeleton({ id, tab, agent }: PageProps): ReactNode {
  const admin = sessionAdmin();
  if (agent !== undefined) return <AgentPageSkeleton id={id} agentId={agent} admin={admin} />;
  return <TabbedSkeleton id={id} tab={tab} action={{ add: admin && tab === 'agents', connect: false }} admin={admin} />;
}

function Missing({ error }: { error: string | null }): ReactNode {
  if (error !== null) return <StateBlock icon="plug" title="The connector was not added" text={error} action={{ label: 'Add it again', onPress: () => { go({ kind: 'org-connector-new' }); } }} />;
  return <StateBlock icon="plug" title="This connector is gone" text="It is not in this organization any more." action={{ label: 'Back to Connectors', onPress: () => { go({ kind: 'org-connectors' }); } }} />;
}

function Body({ id, tab, agent }: PageProps): ReactNode {
  const client = useQueryClient();
  const { data, error, refetch } = useOrgConnectorsQuery();
  const reload = useCallback(() => refreshOrgConnectors(client), [client]);
  const outcome = useSignInReturn(reload);
  const connector = data?.connectors.find((c) => c.id === id);
  useDocumentTitle(connector?.name ?? NAME);
  if (data === undefined && error !== null) return <ErrorState title="Could not load this connector" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (outcome.busy) return <Finishing id={id} tab={tab} known={data} />;
  if (data === undefined) return <PageSkeleton id={id} tab={tab} agent={agent} />;
  if (connector === undefined) return <Missing error={outcome.error} />;
  if (agent !== undefined) return <AgentPage connector={connector} agentId={agent} admin={data.admin} />;
  return <TabbedPage connector={connector} admin={data.admin} tab={tab} outcome={outcome} />;
}

export function OrgConnectorPage(props: PageProps): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${props.id}`} {...props} />;
}
