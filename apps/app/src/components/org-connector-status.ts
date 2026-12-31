import { HttpError } from '@metro-labs/client/api/client';
import { orgConnectorSignedOut, type OrgConnector } from '@metro-labs/client/api/org-connectors';

export function orgConnectorStatus(connector: OrgConnector): { text: string; bad: boolean } {
  if (connector.auth === 'oauth') return connector.signIn === 'connected' ? { text: 'Signed in', bad: false } : { text: 'Signed out', bad: true };
  return connector.auth === 'header' ? { text: 'Key saved', bad: false } : { text: 'No sign-in needed', bad: false };
}

export function toolsNeedSignIn(connector: Pick<OrgConnector, 'auth' | 'signIn'>, error: Error | null): boolean {
  if (connector.auth === 'none') return false;
  return orgConnectorSignedOut(connector) || (error instanceof HttpError && error.status === 424);
}

export function connectorLine(connector: OrgConnector, admin: boolean): string {
  const status = orgConnectorStatus(connector);
  if (status.bad) return status.text;
  const count = connector.agents.length;
  if (count === 0 && !admin) return status.text;
  const agents = count === 0 ? 'No agent yet' : `${String(count)} ${count === 1 ? 'agent' : 'agents'}`;
  return `${status.text} · ${agents}`;
}
