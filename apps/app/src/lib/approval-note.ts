import type { RemoteApproval } from '@metro-labs/client/api/agent-keys';
import { connectorAsk, type ApprovalCard } from '@metro-labs/client/api/approval-card';
import { connectorOfKey } from '@metro-labs/client/api/connector-key';

export interface NamedConnector {
  name: string;
  url: string;
  id?: string;
  verifiedAt?: string | null;
}

interface ListedConnector {
  id: string;
  name: string;
  url: string;
  verifiedAt?: string | null;
  agents: { id: string }[];
}

interface ConnectorsRead {
  data?: { connectors: ListedConnector[] } | undefined;
  error: unknown;
}

export interface ToolsSource {
  id: string;
  verifiedAt: string | null;
}

interface ToolsRead {
  data?: { name: string; title: string }[] | undefined;
  error: unknown;
}

export function namedConnector(key: string, agent: string | null, read: ConnectorsRead): NamedConnector | null | undefined {
  if (read.data === undefined) return read.error === null || read.error === undefined ? undefined : null;
  const found = agent === null ? undefined : connectorOfKey(read.data.connectors, agent, key);
  return found === undefined ? null : { name: found.name, url: found.url, id: found.id, verifiedAt: found.verifiedAt ?? null };
}

export const remoteConnector = (found: RemoteApproval): NamedConnector | null =>
  found.connectorName === null ? null : { name: found.connectorName, url: found.connectorUrl ?? '', id: found.connector, verifiedAt: null };

export function toolsSource(card: ApprovalCard, connector: NamedConnector | null | undefined): ToolsSource | null | undefined {
  if (card.connectorTool === null || connector === null) return null;
  if (connector === undefined) return undefined;
  return connector.id === undefined ? null : { id: connector.id, verifiedAt: connector.verifiedAt ?? null };
}

function listedTitle(tools: { name: string; title: string }[], name: string | null): string | null {
  const found = tools.find((tool) => tool.name === name);
  const title = found?.title.trim() ?? '';
  return title === '' || title === name ? null : title;
}

export function approvalTitle(card: ApprovalCard, source: ToolsSource | null | undefined, read: ToolsRead | undefined): string | undefined {
  if (source === undefined) return undefined;
  if (source === null || read === undefined) return card.title;
  if (read.data === undefined) return read.error === null || read.error === undefined ? undefined : card.title;
  return listedTitle(read.data, card.connectorTool) ?? card.title;
}

export function approvalAsk(card: ApprovalCard, connector: NamedConnector | null | undefined, title: string | undefined): string | undefined {
  if (card.connector === null) return card.ask;
  if (connector === undefined || title === undefined) return undefined;
  return connectorAsk(title, connector?.name ?? card.connector);
}

export const approvalWhere = (card: ApprovalCard, connector: NamedConnector | null | undefined): string | null => (card.connector === null ? null : (connector?.name ?? card.connector));

const capitalized = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

export const ruleLine = (card: ApprovalCard, connector: NamedConnector | null | undefined): string | null =>
  card.connector === null ? null : `${connector?.name ?? capitalized(card.connector)} asks first.`;
