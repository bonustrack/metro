import type { IncomingMessage, ServerResponse } from 'node:http';
import { apiFailure, cors, sendJson } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import type { Database } from '../db/client.js';
import { modelAlerts, type ModelAlert } from '../db/model-alerts.js';
import { callerOf } from '../server-route.js';

const PATH = '/api/agents/alerts';

export interface AgentAlertsDeps {
  keys: KeySource;
  db: () => Database;
  now: () => number;
}

async function answer(req: IncomingMessage, deps: AgentAlertsDeps): Promise<{ alerts: ModelAlert[] }> {
  const { session, owner } = await callerOf(req, deps.keys);
  if (session.role !== 'admin') return { alerts: [] };
  return { alerts: await modelAlerts(deps.db(), owner, deps.now()) };
}

export function handleAgentAlertsRequest(req: IncomingMessage, res: ServerResponse, deps: AgentAlertsDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== PATH && path !== `${PATH}/`) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  if (req.method !== 'GET') {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  answer(req, deps)
    .then((body) => {
      sendJson(req, res, 200, body);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'agent-alerts');
    });
  return true;
}
