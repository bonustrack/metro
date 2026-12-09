import { createHmac } from 'node:crypto';
import { combineConnectorPolicies, connectorPoliciesBlocked, connectorPolicyOf, openestConnectorPolicy, personGrants, type ConnectorPolicy, type ConnectorPolicyLayers } from '@metro-labs/http/connector-policy';
import type { AssignedConnector } from './db/connector-delivery.js';
import type { ConnectorRow } from './db/connectors.js';
import { grantPolicyOf } from './db/member-access.js';

export const credentialRevision = (key: Buffer, row: ConnectorRow): string => createHmac('sha256', key).update(JSON.stringify(['metro-connector-credential/v1', row.owner, row.id, row.auth, row.authGeneration, row.secret])).digest('base64url');

const peopleOf = (row: AssignedConnector): Pick<ConnectorPolicyLayers, 'people' | 'askers'> => ({
  ...(row.grants === undefined ? {} : { people: row.grants.map(grantPolicyOf) }),
  ...(row.askers === undefined ? {} : { askers: row.askers.map((grants) => grants.map(grantPolicyOf)) }),
});

export function deliveryPolicy(row: AssignedConnector): { policy: ConnectorPolicy; policyLayers: ConnectorPolicyLayers; valid: boolean; blocked: boolean } {
  try {
    const global: unknown = row.connector.policy === null ? {} : JSON.parse(row.connector.policy);
    const assignment: unknown = row.assignmentPolicy === null ? {} : JSON.parse(row.assignmentPolicy);
    const policyLayers: ConnectorPolicyLayers = { organization: connectorPolicyOf(global), agent: connectorPolicyOf(assignment), ...peopleOf(row) };
    const agent = personGrants(policyLayers).reduce((held, grants) => combineConnectorPolicies(held, openestConnectorPolicy(grants, {})), policyLayers.agent);
    const policy = combineConnectorPolicies(policyLayers.organization, agent);
    return { policy, policyLayers, valid: true, blocked: connectorPoliciesBlocked(policyLayers) };
  } catch {
    const policy = { read: 'deny', write: 'deny' } as const;
    return { policy, policyLayers: { organization: policy, agent: policy }, valid: false, blocked: true };
  }
}
