import type { ConnectorAuth } from '@metro-labs/http/connector-mcp';
import { parsePublicConnectorUrl } from '@metro-labs/http/connector-public-url';
import { ConnectorUnauthorized } from '@metro-labs/http/connector-url';
import { connectorAuthOf } from '@metro-labs/connectors/catalogue';
import type { ConnectorCaller } from '@metro-labs/connectors/db/connector-delivery';
import type { ConnectorRow } from '@metro-labs/connectors/db/connectors';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import { openConnectorSecret, type ConnectorSecret } from '@metro-labs/connectors/model';
import { refreshConnector } from '@metro-labs/connectors/refresh';
import { credentialRevision } from '@metro-labs/connectors/revision';
import type { McpDeps } from './deps.js';
import { CallError } from './errors.js';

export interface VendorTarget {
  url: URL;
  auth: ConnectorAuth;
  secret: ConnectorSecret;
  revision: string;
}

type OAuthSecret = Extract<ConnectorSecret, { kind: 'oauth' }>;
type CredentialDeps = Pick<McpDeps, 'key' | 'store' | 'fetch' | 'now' | 'refreshes'>;

const signinError = (name: string): CallError => new CallError('signin', `${name} needs to be signed in again on metro.box (Connectors), so Metro cannot use it now.`);
const unavailableError = (name: string): CallError => new CallError('unavailable', `${name} cannot be used right now. Try again in a few minutes.`);
const missingError = (identity: ConnectorCaller): CallError => new CallError('not_found', isMemberIdentity(identity) ? 'That connector is no longer shared with you.' : 'That connector is no longer assigned to this agent.');

const expired = (secret: OAuthSecret, now: number): boolean => secret.tokens?.expiresAt !== undefined && secret.tokens.expiresAt <= now;

function needsRefresh(secret: ConnectorSecret | null, now: number): boolean {
  if (secret?.kind !== 'oauth' || secret.tokens === undefined) return false;
  if (secret.imported !== undefined) return secret.imported.state === 'owned' && expired(secret, now);
  return secret.tokens.resource === undefined || expired(secret, now);
}

function opened(deps: CredentialDeps, row: ConnectorRow): ConnectorSecret | null {
  try {
    return openConnectorSecret(deps.key, row);
  } catch {
    return null;
  }
}

async function currentRow(deps: CredentialDeps, identity: ConnectorCaller, connectorId: string): Promise<ConnectorRow> {
  const row = (await deps.store.assigned(identity)).find((assigned) => assigned.connector.id === connectorId);
  if (row === undefined) throw missingError(identity);
  return row.connector;
}

function checkOAuth(secret: OAuthSecret, name: string, now: number): void {
  if (secret.imported !== undefined && secret.imported.state !== 'owned') throw secret.imported.state === 'signin' ? signinError(name) : unavailableError(name);
  if (secret.tokens?.resource === undefined) throw signinError(name);
  if (expired(secret, now)) throw secret.tokens.refreshToken === undefined ? signinError(name) : unavailableError(name);
}

function targetOf(deps: CredentialDeps, row: ConnectorRow): VendorTarget {
  const secret = opened(deps, row);
  if (secret === null || secret.kind !== row.auth) throw unavailableError(row.name);
  if (secret.kind === 'oauth') checkOAuth(secret, row.name, deps.now());
  let url: URL;
  try {
    url = parsePublicConnectorUrl(secret.targetUrl);
  } catch {
    throw unavailableError(row.name);
  }
  return { url, auth: connectorAuthOf(secret), secret, revision: credentialRevision(deps.key, row) };
}

async function refreshed(deps: CredentialDeps, identity: ConnectorCaller, connectorId: string, forced?: string): Promise<void> {
  await deps.refreshes.run(`${connectorId}:${forced ?? ''}`, async () => {
    await refreshConnector(deps, identity, connectorId, forced === undefined ? undefined : { connectorId, revision: forced });
    return undefined;
  });
}

async function vendorTarget(deps: CredentialDeps, identity: ConnectorCaller, connectorId: string, forced?: string, known?: ConnectorRow): Promise<VendorTarget> {
  let row = known ?? (await currentRow(deps, identity, connectorId));
  if (forced !== undefined || needsRefresh(opened(deps, row), deps.now())) {
    await refreshed(deps, identity, connectorId, forced);
    row = await currentRow(deps, identity, connectorId);
  }
  return targetOf(deps, row);
}

export async function renewing<T>(target: (forced?: string) => Promise<VendorTarget>, signin: () => Promise<Error>, work: (target: VendorTarget) => Promise<T>): Promise<T> {
  const first = await target();
  try {
    return await work(first);
  } catch (err) {
    if (!(err instanceof ConnectorUnauthorized)) throw err;
  }
  if (first.secret.kind !== 'oauth') throw await signin();
  const second = await target(first.revision);
  if (second.revision === first.revision) throw await signin();
  try {
    return await work(second);
  } catch (err) {
    throw err instanceof ConnectorUnauthorized ? await signin() : err;
  }
}

export function withCredential<T>(deps: CredentialDeps, identity: ConnectorCaller, connectorId: string, work: (target: VendorTarget) => Promise<T>, known?: ConnectorRow): Promise<T> {
  const signin = async (): Promise<Error> => signinError((await currentRow(deps, identity, connectorId)).name);
  return renewing((forced) => vendorTarget(deps, identity, connectorId, forced, forced === undefined ? known : undefined), signin, work);
}
