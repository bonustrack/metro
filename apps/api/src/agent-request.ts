import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, sendJson } from '@metro-labs/http/api-http';
import { AgentKeyMissing, signedAgentRequest, type AgentRequestDeps } from '@metro-labs/connectors/agent-auth';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';

export type { AgentRequestDeps };

export interface SignedRequest {
  identity: AgentKeyRow;
  body: unknown;
}

export async function signedRequest(req: IncomingMessage, deps: AgentRequestDeps, max: number): Promise<SignedRequest> {
  const { identity, bytes } = await signedAgentRequest(req, deps, max);
  try {
    return { identity, body: JSON.parse(bytes.toString('utf8')) as unknown };
  } catch {
    throw new ApiError('the body must be JSON', 400);
  }
}

export function agentFailure(req: IncomingMessage, res: ServerResponse, err: unknown, what: string): void {
  if (err instanceof AgentKeyMissing) sendJson(req, res, err.status, { error: err.message, code: 'agent_key_missing' });
  else apiFailure(req, res, err, what);
}
