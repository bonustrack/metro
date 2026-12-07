import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { sendJson } from '@metro-labs/http/api-http';
import { failureText } from '@metro-labs/connectors/db/errors';
import type { MemoryDeps } from '@metro-labs/connectors/memory-model';
import { agentFailure, signedRequest, type AgentRequestDeps } from '../agent-request.js';
import { importMemory } from './import.js';

const IMPORT_PATH = '/api/agents/memory/import';
const IMPORT_BODY_MAX = 48 * 1024 * 1024;

export type AgentMemoryDeps = MemoryDeps & AgentRequestDeps;

async function answer(req: IncomingMessage, deps: AgentMemoryDeps): Promise<unknown> {
  const { identity, body } = await signedRequest(req, deps, IMPORT_BODY_MAX);
  return importMemory(deps, identity.owner, identity.agent, body);
}

export function handleAgentMemoryRequest(req: IncomingMessage, res: ServerResponse, deps: AgentMemoryDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== IMPORT_PATH) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  answer(req, deps)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      agentFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'agent-memory');
    });
  return true;
}
