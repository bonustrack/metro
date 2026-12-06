import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { sendJson } from '@metro-labs/http/api-http';
import { failureText } from '@metro-labs/connectors/db/errors';
import type { MemoryDeps } from '@metro-labs/connectors/memory-model';
import { agentFailure, signedRequest, type AgentRequestDeps } from '../agent-request.js';
import { agentWrite, type AgentAction } from './agent-write.js';
import { importMemory } from './import.js';
import { syncMemory } from './sync.js';

const BASE = '/api/agents/memory/';
const ACTIONS = new Set<string>(['write', 'edit', 'delete', 'move']);
const SYNC_BODY_MAX = 4096;
const WRITE_BODY_MAX = 8 * 1024 * 1024;
const IMPORT_BODY_MAX = 48 * 1024 * 1024;

export type AgentMemoryDeps = MemoryDeps & AgentRequestDeps;

const isAction = (name: string): name is AgentAction => ACTIONS.has(name);

function bodyMax(name: string): number {
  if (name === 'sync') return SYNC_BODY_MAX;
  return name === 'import' ? IMPORT_BODY_MAX : WRITE_BODY_MAX;
}

async function answer(req: IncomingMessage, deps: AgentMemoryDeps, name: string): Promise<unknown> {
  const { identity, body } = await signedRequest(req, deps, bodyMax(name));
  if (name === 'sync') return syncMemory(deps, identity.owner, identity.agent, body);
  if (name === 'import') return importMemory(deps, identity.owner, identity.agent, body);
  if (isAction(name)) return agentWrite(deps, identity.owner, identity.agent, name, body);
  throw new ApiError('not found', 404);
}

export function handleAgentMemoryRequest(req: IncomingMessage, res: ServerResponse, deps: AgentMemoryDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (!path.startsWith(BASE)) return false;
  const name = path.slice(BASE.length);
  if (name !== 'sync' && name !== 'import' && !isAction(name)) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  answer(req, deps, name)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      agentFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'agent-memory');
    });
  return true;
}
