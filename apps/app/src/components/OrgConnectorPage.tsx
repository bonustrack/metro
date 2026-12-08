import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { completeOrgConnectorSignIn, orgConnectorReturnWaiting, setOrgConnectorPolicy, takeOrgConnectorReturn, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import { isRemote, serverLabel } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import type { ConnectorTab } from '@metro-labs/client/selection';
import { AgentFace } from './connectors/AgentFace.js';
import { AgentRules, ResetRules, agentSubtitle } from './connectors/AgentRules.js';
import { useAgentBox } from './connectors/ConnectorEvents.js';
import { useAddAgent, ConnectorAgents } from './connectors/ConnectorAgents.js';
import { ConnectButton } from './connectors/ConnectButton.js';
import { ConnectorHeader, type ConnectorTabId } from './connectors/ConnectorHeader.js';
import { ConnectorMenu } from './connectors/ConnectorMenu.js';
import { ConnectorSummary } from './connectors/ConnectorSummary.js';
import { ConnectorSettings } from './connectors/ConnectorSettings.js';
import { ToolExplorer, type NamedPolicy } from './connectors/ToolExplorer.js';
import { People } from './people/People.js';
import { ErrorState } from './ui/ErrorState.js';
import { Groups } from './ui/Group.js';
import { PageHeader } from './ui/PageHeader.js';
import { RoundButton } from './ui/RoundButton.js';
import { RowsSkeleton } from './ui/RowsSkeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { AVATAR_SIZE } from './ui/sizes.js';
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

const returnWaiting = (): boolean => initialOrgConnectorReturnWaiting() || orgConnectorReturnWaiting();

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

function Finishing(): ReactNode {
  return (
    <Groups>
      <Text size="md" color="secondary">Finishing the sign-in…</Text>
      <RowsSkeleton rows={6} />
    </Groups>
  );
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

function AgentPage({ connector, agentId, admin }: { connector: OrgConnector; agentId: string; admin: boolean }): ReactNode {
  const server = useServersQuery().data?.find((row) => row.id === agentId);
  const [row] = useAgentRows(server === undefined ? [] : [server]);
  const remote = server !== undefined && isRemote(server);
  const box = useAgentBox(server?.host, remote);
  const name = server === undefined ? 'This agent' : serverLabel(server);
  const crumbs = [
    { label: 'Connectors', href: routeHash({ kind: 'org-connectors' }) },
    { label: connector.name, href: routeHash({ kind: 'org-connector', id: connector.id, tab: 'agents' }) },
    { label: name },
  ];
  return (
    <Groups>
      <Column>
        <PageHeader crumbs={crumbs} title={name} subtitle={agentSubtitle(connector, name)} leading={server === undefined ? undefined : <AgentFace server={server} dot={row?.line.dot ?? null} size={AVATAR_SIZE.header} />}
          action={admin ? <ResetRules connector={connector} agentId={agentId} /> : undefined} />
        <ConnectorSummary connector={connector} agentId={agentId} name={name} remote={remote} />
      </Column>
      <AgentRules connector={connector} agentId={agentId} name={name} admin={admin} box={box} onRemoved={() => { go({ kind: 'org-connector', id: connector.id, tab: 'agents' }); }} />
    </Groups>
  );
}

interface PageProps {
  id: string;
  tab?: ConnectorTab;
  agent?: string;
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
  useDocumentTitle(connector?.name ?? 'Connector');
  if (data === undefined && error !== null) return <ErrorState title="Could not load this connector" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (outcome.busy) return <Finishing />;
  if (data === undefined) return <RowsSkeleton rows={6} />;
  if (connector === undefined) return <Missing error={outcome.error} />;
  if (agent !== undefined) return <AgentPage connector={connector} agentId={agent} admin={data.admin} />;
  return <TabbedPage connector={connector} admin={data.admin} tab={tab} outcome={outcome} />;
}

export function OrgConnectorPage(props: PageProps): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${props.id}`} {...props} />;
}
