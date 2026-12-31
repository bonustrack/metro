import type { IncomingMessage, ServerResponse } from 'node:http';
import { sessionRoute } from '@metro-labs/http/api-http';
import type { AgentSummary } from './file-admin.js';

const PATH = '/api/agents';

export interface AgentApiDeps {
  listAgents: () => AgentSummary[];
}

export const handleAgentApiRequest = (req: IncomingMessage, res: ServerResponse, deps: AgentApiDeps): boolean =>
  sessionRoute(req, res, { methods: { [PATH]: ['GET'] }, admin: false, label: 'agent-api' }, () => Promise.resolve({ agents: deps.listAgents() }));
