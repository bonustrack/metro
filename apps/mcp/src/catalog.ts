import { connectorLabel, type ConnectorLabel } from '@metro-labs/http/mcp-server-tools';
import { connectorKeys } from '@metro-labs/core/connector-keys';
import type { AskerAccess } from '@metro-labs/connectors/db/asker-access';
import type { AssignedConnector } from '@metro-labs/connectors/db/connector-delivery';
import type { Who } from './chat-turn.js';
import type { McpDeps } from './deps.js';
import type { McpIdentity } from './identity.js';
import { connectorAccess, type ConnectorAccess } from './policy.js';

export interface AgentConnector {
  id: string;
  key: string;
  name: string;
  assigned: AssignedConnector;
  access: ConnectorAccess;
}

function forAskers(row: AssignedConnector, access: AskerAccess | null): AssignedConnector[] {
  if (access === null) return [row];
  const askers = access.connectors.get(row.connector.id);
  return askers === undefined ? [] : [{ ...row, askers }];
}

export async function agentConnectors(deps: Pick<McpDeps, 'store'>, identity: McpIdentity, access: AskerAccess | null = null, held?: readonly AssignedConnector[]): Promise<AgentConnector[]> {
  const rows = held ?? (await deps.store.assigned(identity));
  const keys = connectorKeys(rows.map((row) => ({ id: row.connector.id, name: row.connector.name })));
  return rows
    .flatMap((row) => forAskers(row, access))
    .map((row) => ({ id: row.connector.id, key: keys.get(row.connector.id) ?? row.connector.id, name: row.connector.name, assigned: row, access: connectorAccess(row) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

export const visibleConnectors = (connectors: AgentConnector[]): AgentConnector[] => connectors.filter((connector) => !connector.access.blocked);

export const labelsOf = (connectors: AgentConnector[]): ConnectorLabel[] => visibleConnectors(connectors).map((connector) => ({ key: connector.key, name: connector.name }));

const SENTENCES: Record<Who, { none: string; some: string; missing: string }> = {
  agent: { none: 'This agent has no connectors it may use.', some: "This agent's connectors:", missing: 'assigned to this agent' },
  person: { none: 'No connector is shared with you.', some: 'The connectors shared with you:', missing: 'shared with you' },
  chat: { none: 'This agent may use no connector in this chat: the people it answers here are not allowed any of its connectors.', some: 'The connectors this agent may use in this chat:', missing: 'available to this agent in this chat' },
};

export const missingWords = (who: Who): string => SENTENCES[who].missing;

export function connectorsSentence(connectors: AgentConnector[], who: Who = 'agent'): string {
  const labels = labelsOf(connectors);
  const words = SENTENCES[who];
  return labels.length === 0 ? words.none : `${words.some} ${labels.map(connectorLabel).join(', ')}.`;
}
