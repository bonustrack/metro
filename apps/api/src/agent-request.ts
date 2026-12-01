import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, readBodyBytes, sendJson } from '@metro-labs/http/api-http';
import { AgentKeyMissing, refuseBrowser, type AgentAuth } from '@metro-labs/connectors/agent-auth';
import type { AgentKeyRow, AgentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import type { AgentNonceStore } from '@metro-labs/connectors/db/agent-nonces';

export interface AgentRequestDeps {
  identities: Pick<AgentKeyStore, 'find'>;
  nonces: AgentNonceStore;
  auth: AgentAuth;
}

export interface SignedRequest {
  identity: AgentKeyRow;
  body: unknown;
}

export async function signedRequest(req: IncomingMessage, deps: AgentRequestDeps, max: number): Promise<SignedRequest> {
  refuseBrowser(req);
  const bytes = await readBodyBytes(req, max);
  const proof = deps.auth.proofOf(req);
  const identity = await deps.identities.find(proof.keyId);
  if (identity === null) throw new AgentKeyMissing();
  deps.auth.accept(req, bytes, proof, identity.signingKey, identity.owner);
  await deps.nonces.consume(proof, identity.owner);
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
