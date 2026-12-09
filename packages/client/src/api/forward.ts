import { recordOf, str } from '../read.js';
import { accountPath } from './attach.js';
import { call, JSON_HEADERS } from './client.js';

export interface ForwardSet {
  host: string;
  secret: string;
}

const forwardPath = (agentId: string, station: string, accountId: string): string => `${accountPath(agentId, station, accountId)}/forward`;

export async function setForward(agentId: string, station: string, accountId: string, url: string): Promise<ForwardSet> {
  const body = recordOf(await call({ method: 'PUT', path: forwardPath(agentId, station, accountId), headers: { ...JSON_HEADERS }, body: JSON.stringify({ url }) }));
  const forwarded = { host: str(recordOf(body.forward).host), secret: str(recordOf(body.secret).value) };
  if (forwarded.host === '' || forwarded.secret === '') throw new Error('Metro returned an unexpected response.');
  return forwarded;
}

export async function clearForward(agentId: string, station: string, accountId: string): Promise<void> {
  await call({ method: 'DELETE', path: forwardPath(agentId, station, accountId) });
}
