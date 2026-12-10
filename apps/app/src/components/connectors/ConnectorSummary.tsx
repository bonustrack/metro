import { type ReactNode } from 'react';
import type { OrgConnector } from '@metro-labs/client/api/org-connectors';
import { Summary, SummarySkeleton } from '../ui/Summary.js';
import { plainText } from '../../lib/rule-sentence.js';
import { connectorSummary } from '../../lib/connector-summary.js';
import { useChatApprovals } from '../../lib/chat-approvals.js';
import { useIsNarrow } from '../../lib/media.js';
import { useOrgConnectorToolsQuery } from '../../lib/org-connector-queries.js';

const NOT_HELD_PENDING = [236] as const;
const RULES_PENDING = [420] as const;
const RULES_WRAP_PENDING = ['100%', '58%'] as const;

interface ConnectorSummaryProps {
  connector: OrgConnector;
  agentId: string;
  name: string;
  remote: boolean;
}

export function ConnectorSummarySkeleton({ held = true }: { held?: boolean }): ReactNode {
  const narrow = useIsNarrow();
  if (!held) return <SummarySkeleton width={NOT_HELD_PENDING} />;
  return <SummarySkeleton width={narrow ? RULES_WRAP_PENDING : RULES_PENDING} />;
}

export function ConnectorSummary({ connector, agentId, name, remote }: ConnectorSummaryProps): ReactNode {
  const tools = useOrgConnectorToolsQuery(connector);
  const chatApprovals = useChatApprovals();
  const held = connector.agents.some((agent) => agent.id === agentId);
  const segments = connectorSummary({ agent: name, agentId, connector, tools: tools.data ?? null, remote, chatApprovals });
  if (held && tools.isPending && tools.fetchStatus !== 'idle') return <SummarySkeleton sample={plainText(segments)} />;
  return <Summary segments={segments} />;
}
