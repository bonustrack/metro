import { connectorLabel, type ConnectorLabel } from '@metro-labs/http/mcp-server-tools';
import { connectorKeys } from '@metro-labs/core/connector-keys';
import type { AssignedConnector } from '@metro-labs/connectors/db/connector-delivery';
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

export async function agentConnectors(deps: Pick<McpDeps, 'store'>, identity: McpIdentity): Promise<AgentConnector[]> {
  const rows = await deps.store.assigned(identity);
  const keys = connectorKeys(rows.map((row) => ({ id: row.connector.id, name: row.connector.name })));
  return rows
    .map((row) => ({ id: row.connector.id, key: keys.get(row.connector.id) ?? row.connector.id, name: row.connector.name, assigned: row, access: connectorAccess(row) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

export const visibleConnectors = (connectors: AgentConnector[]): AgentConnector[] => connectors.filter((connector) => !connector.access.blocked);

export const labelsOf = (connectors: AgentConnector[]): ConnectorLabel[] => visibleConnectors(connectors).map((connector) => ({ key: connector.key, name: connector.name }));

export function connectorsSentence(connectors: AgentConnector[], person = false): string {
  const labels = labelsOf(connectors);
  if (person) return labels.length === 0 ? 'No connector is shared with you.' : `The connectors shared with you: ${labels.map(connectorLabel).join(', ')}.`;
  return labels.length === 0 ? 'This agent has no connectors it may use.' : `This agent's connectors: ${labels.map(connectorLabel).join(', ')}.`;
}
