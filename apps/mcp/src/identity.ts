import type { ConnectorCaller } from '@metro-labs/connectors/db/connector-delivery';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';

export type McpIdentity = ConnectorCaller;

export const callerTag = (identity: McpIdentity): Record<string, string> => (isMemberIdentity(identity) ? { member: identity.membership } : { agent: identity.agent });

export const callerKey = (identity: McpIdentity): string => (isMemberIdentity(identity) ? `member:${identity.membership}` : identity.agent);
