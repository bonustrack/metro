import { isRecord, str, unexpected } from '../read.js';
import { call } from './client.js';
import { builtInDaemon } from '../auth/daemon.js';

export interface AppGrant {
  id: string;
  client: string;
  returnTo: string;
  expiresAt: number;
  gateway: boolean;
}

const grantUrl = (id: string): string => `${builtInDaemon()}/api/oauth/grants/${encodeURIComponent(id)}`;

export async function fetchAppGrant(id: string): Promise<AppGrant> {
  const body = await call({ method: 'GET', base: grantUrl(id) });
  const grant = isRecord(body) ? body.grant : undefined;
  if (!isRecord(grant) || typeof grant.expiresAt !== 'number') throw unexpected();
  const gateway = Array.isArray(grant.requested) && grant.requested.includes('gateway');
  return { id: str(grant.id), client: str(grant.client), returnTo: str(grant.returnTo), expiresAt: grant.expiresAt, gateway };
}

export type AppScope = 'connectors' | 'memory' | 'gateway';

export type AppGrantAnswer = { decision: 'allow'; agent: string; scopes: AppScope[] } | { decision: 'allow'; self: true; scopes: AppScope[] } | { decision: 'deny' };

export async function answerAppGrant(id: string, answer: AppGrantAnswer): Promise<string> {
  const body = await call({ method: 'POST', base: grantUrl(id), headers: { 'content-type': 'application/json' }, body: JSON.stringify(answer) });
  if (!isRecord(body) || typeof body.redirect !== 'string') throw unexpected();
  return body.redirect;
}
