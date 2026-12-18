import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { sendJson } from '@metro-labs/http/api-http';
import { signedAgentRequest, type AgentRequestDeps } from '@metro-labs/connectors/agent-auth';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import type { ModelDeliveryStore } from '@metro-labs/connectors/db/model-delivery';
import type { OrgModelStore } from '@metro-labs/connectors/db/models';
import { agentFailure } from '../agent-request.js';
import { modelKey, refreshDeps } from './deps.js';
import { agentModelsOf, type AgentConnection, type AgentModels } from '@metro-labs/connectors/model-agent';

const MODELS = '/api/agents/models';
const BODY_MAX = 4096;

export interface AgentModelsDeps extends AgentRequestDeps {
  key: () => Buffer | null;
  store: OrgModelStore;
  delivery: ModelDeliveryStore;
  fetch: FetchLike;
  now: () => number;
}

const factsOnly = (connection: AgentConnection): AgentConnection => ({ ...connection, credential: null });

async function delivered(deps: AgentModelsDeps, identity: AgentKeyRow): Promise<AgentModels> {
  const models = await agentModelsOf(refreshDeps(deps, modelKey(deps)), await deps.delivery.setup(identity), identity.owner);
  return { ...models, connections: models.connections.map(factsOnly) };
}

export function handleAgentModelsRequest(req: IncomingMessage, res: ServerResponse, deps: AgentModelsDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== MODELS) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  signedAgentRequest(req, deps, BODY_MAX)
    .then(({ identity }) => delivered(deps, identity))
    .then((body) => {
      sendJson(req, res, 200, body);
    })
    .catch((err: unknown) => {
      agentFailure(req, res, err, 'agent-models');
    });
  return true;
}
