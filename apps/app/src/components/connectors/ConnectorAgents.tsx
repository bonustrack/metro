import { type ReactNode, useState } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { assignOrgConnector, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { Modal } from '../Modal.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups, Rows } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { AgentFace, AgentFaceSkeleton, SummaryLine } from './AgentFace.js';
import { useAgentRows, type AgentRow } from '../../lib/agent-rows.js';
import { explorerTools, type ExplorerTool } from '../../lib/connector-rules.js';
import { agentRuleSummary } from '../../lib/connector-summary.js';
import { refreshOrgConnectors, useOrgConnectorToolsQuery } from '../../lib/org-connector-queries.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { routeHash } from '@metro-labs/client/route';

const HELD_LABEL = 'Agents';
const HELD_PENDING = [
  { title: 52, subtitle: 162 },
  { title: 40, subtitle: 128 },
  { title: 46, subtitle: 150 },
] as const;
const NAME_STAND_IN = 'Connector';
const OTHER_PENDING = { title: 48, subtitle: 112 } as const;

const heldNote = (name: string): string => `An agent can only be stricter than the organization. Open one to change its rules or remove ${name} from it.`;

interface Split {
  held: AgentRow[];
  others: AgentRow[];
}

const byName = (a: AgentRow, b: AgentRow): number => a.name.localeCompare(b.name);

function useSplit(connector: OrgConnector, servers: Server[]): Split {
  const rows = useAgentRows(servers);
  const holds = new Set(connector.agents.map((agent) => agent.id));
  return { held: rows.filter((row) => holds.has(row.server.id)).sort(byName), others: rows.filter((row) => !holds.has(row.server.id)).sort(byName) };
}

function useAssign(onDone?: () => void): { busy: string | null; error: string | null; add: (connector: OrgConnector, server: Server) => void } {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const add = (connector: OrgConnector, server: Server): void => {
    if (busy !== null) return;
    setBusy(server.id);
    setError(null);
    assignOrgConnector(connector.id, server.id)
      .then(() => refreshOrgConnectors(client))
      .then(() => { onDone?.(); })
      .catch((err: unknown) => { setError(queryError(err, `Could not add ${connector.name} to ${serverLabel(server)}.`)); })
      .finally(() => { setBusy(null); });
  };
  return { busy, error, add };
}

interface ChoicesProps {
  servers: UseQueryResult<Server[]>;
  others: AgentRow[];
  onAdd: ((server: Server) => void) | undefined;
}

function Choices({ servers, others, onAdd }: ChoicesProps): ReactNode {
  if (servers.data === undefined && servers.error !== null) return <ErrorState title="Could not load the agents" text={queryError(servers.error, 'Metro did not answer.')} onRetry={servers.refetch} />;
  if (servers.data === undefined) return <RowsSkeleton rows={3} title={OTHER_PENDING.title} subtitle={OTHER_PENDING.subtitle} leading={<AgentFaceSkeleton />} />;
  if (others.length === 0) return <Text size="md" color="secondary">Every agent has it already.</Text>;
  return (
    <Rows>
      {others.map((row) => (
        <Item key={row.server.id} title={row.name} subtitle={row.line.text} subtitlePending={row.line.pending} leading={<AgentFace server={row.server} dot={row.line.dot} />} chevron={false}
          onPress={onAdd === undefined ? undefined : () => { onAdd(row.server); }} />
      ))}
    </Rows>
  );
}

function AddModal({ connector, servers, others, onClose }: { connector: OrgConnector; servers: UseQueryResult<Server[]>; others: AgentRow[]; onClose: () => void }): ReactNode {
  const assign = useAssign(onClose);
  return (
    <Modal title="Add an agent" open onClose={onClose}>
      <Column gap={16}>
        <Text size="md" color="secondary">{`The agent gets ${connector.name} with the rules of the organization.`}</Text>
        <Choices servers={servers} others={others} onAdd={assign.busy === null ? (server) => { assign.add(connector, server); } : undefined} />
        {assign.error === null ? null : <Text size="md" color="danger">{assign.error}</Text>}
      </Column>
    </Modal>
  );
}

export function useAddAgent(connector: OrgConnector): { open: () => void; modal: ReactNode } {
  const query = useServersQuery();
  const { others } = useSplit(connector, query.data ?? []);
  const [adding, setAdding] = useState(false);
  return { open: () => { setAdding(true); }, modal: adding ? <AddModal connector={connector} servers={query} others={others} onClose={() => { setAdding(false); }} /> : null };
}

function HeldFrame({ connector, count, children }: { connector: OrgConnector; count: number; children: ReactNode }): ReactNode {
  return (
    <Group label={count === 0 ? `No agent has ${connector.name} yet` : HELD_LABEL} note={count === 0 ? undefined : heldNote(connector.name)} wide>
      {children}
    </Group>
  );
}

function HeldRowSkeleton({ index }: { index: number }): ReactNode {
  const row = HELD_PENDING[index % HELD_PENDING.length] ?? HELD_PENDING[0];
  return <ItemSkeleton title={row.title} subtitle={row.subtitle} leading={<AgentFaceSkeleton />} chevron />;
}

function HeldRows({ connector, held, tools }: { connector: OrgConnector; held: AgentRow[]; tools: ExplorerTool[] | null }): ReactNode {
  return (
    <HeldFrame connector={connector} count={held.length}>
      {held.map((row) => {
        const own = connector.agents.find((agent) => agent.id === row.server.id)?.policy ?? {};
        return (
          <Item key={row.server.id} title={row.name} subtitle={<SummaryLine summary={agentRuleSummary(connector.policy, own, tools)} />} leading={<AgentFace server={row.server} dot={row.line.dot} />}
            href={routeHash({ kind: 'org-connector', id: connector.id, tab: 'agents', agent: row.server.id })} />
        );
      })}
    </HeldFrame>
  );
}

export function ConnectorAgentsSkeleton({ connector }: { connector?: OrgConnector | undefined }): ReactNode {
  if (connector !== undefined) return <ListsSkeleton connector={connector} />;
  return (
    <Skeleton>
      <Group label={HELD_LABEL} note={<SkeletonText size="xs" sample={heldNote(NAME_STAND_IN)} />} wide>
        {HELD_PENDING.map((row, index) => (
          <HeldRowSkeleton key={row.title} index={index} />
        ))}
      </Group>
    </Skeleton>
  );
}

function OtherRows({ connector, others, admin }: { connector: OrgConnector; others: AgentRow[]; admin: boolean }): ReactNode {
  const assign = useAssign();
  if (others.length === 0) return null;
  return (
    <Group label="Agents without access" error={assign.error} wide>
      {others.map((row) => (
        <Item key={row.server.id} title={row.name} subtitle={row.line.text} subtitleTone={row.line.tone} subtitlePending={row.line.pending} leading={<AgentFace server={row.server} dot={row.line.dot} />} chevron={false}
          trailing={admin ? <Button color="secondary" label="Add" loading={assign.busy === row.server.id} disabled={assign.busy !== null} onPress={() => { assign.add(connector, row.server); }} /> : undefined} />
      ))}
    </Group>
  );
}

function Lists({ connector, admin, servers }: { connector: OrgConnector; admin: boolean; servers: Server[] }): ReactNode {
  const { held, others } = useSplit(connector, servers);
  const listed = useOrgConnectorToolsQuery(connector).data;
  const tools = listed === undefined ? null : explorerTools(listed, [connector.policy]);
  return (
    <Groups>
      <HeldRows connector={connector} held={held} tools={tools} />
      <OtherRows connector={connector} others={others} admin={admin} />
    </Groups>
  );
}

function ListsSkeleton({ connector }: { connector: OrgConnector }): ReactNode {
  return (
    <Skeleton>
      <Groups>
        <HeldFrame connector={connector} count={connector.agents.length}>
          {connector.agents.map((agent, index) => (
            <HeldRowSkeleton key={agent.id} index={index} />
          ))}
        </HeldFrame>
      </Groups>
    </Skeleton>
  );
}

export function ConnectorAgents({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const servers = useServersQuery();
  if (servers.data === undefined && servers.error !== null) return <ErrorState title="Could not load the agents" text={queryError(servers.error, 'Metro did not answer.')} onRetry={servers.refetch} />;
  if (servers.data === undefined) return <ListsSkeleton connector={connector} />;
  return <Lists connector={connector} admin={admin} servers={servers.data} />;
}
