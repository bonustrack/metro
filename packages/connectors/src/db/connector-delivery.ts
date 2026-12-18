import { and, eq, exists, getTableColumns, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import type { AgentKeyRow } from './agent-keys.js';
import { isTokenIdentity, type AgentTokenIdentity } from './agent-tokens.js';
import { BEARER_ROW, bearerOf, bearerSources, JOINED, type Bearer } from './bearers.js';
import type { Database } from './database.js';
import { editConnectorIn, type ConnectorEdit, type ConnectorRow } from './connectors.js';
import { grantReaches, memberHeld } from './member-access.js';
import { isMemberIdentity, type MemberIdentity } from './member-tokens.js';
import { itemGrants } from './role-schema.js';
import { agents, agentKeys, agentTokens, connectorAgents, connectors } from './schema.js';

export type DeliveryIdentity = AgentKeyRow | AgentTokenIdentity;

export type ConnectorCaller = DeliveryIdentity | MemberIdentity;

export interface AssignedConnector {
  connector: ConnectorRow;
  assignmentPolicy: string | null;
  grants?: readonly (string | null)[];
  askers?: readonly (readonly (string | null)[])[];
}

export interface ConnectorDeliveryStore {
  assigned: (identity: ConnectorCaller) => Promise<AssignedConnector[]>;
  refresh: (identity: ConnectorCaller, id: string, at: string, edit: (row: AssignedConnector) => Promise<ConnectorEdit>) => Promise<void>;
}

function credentialHeld(db: Database, identity: DeliveryIdentity): SQL {
  const one = { one: sql`1` };
  if (isTokenIdentity(identity))
    return exists(db.select(one).from(agentTokens).where(and(eq(agentTokens.id, identity.tokenId), eq(agentTokens.agent, agents.id), eq(agentTokens.owner, agents.owner), isNull(agentTokens.revokedAt))));
  return and(isNotNull(agents.host), exists(
    db.select(one).from(agentKeys).where(and(
      eq(agentKeys.agent, agents.id),
      eq(agentKeys.owner, agents.owner),
      eq(agentKeys.keyId, identity.keyId),
      eq(agentKeys.signingKey, identity.signingKey),
      eq(agentKeys.enrolledAt, identity.enrolledAt),
    )),
  )) ?? sql`false`;
}

function assignedQuery(db: Database, identity: DeliveryIdentity, id?: string) {
  return db.select({ connector: getTableColumns(connectors), assignmentPolicy: connectorAgents.policy })
    .from(connectorAgents)
    .innerJoin(connectors, and(eq(connectors.id, connectorAgents.connector), eq(connectors.owner, identity.owner)))
    .innerJoin(agents, and(eq(agents.id, connectorAgents.agent), eq(agents.owner, identity.owner)))
    .where(and(eq(agents.id, identity.agent), credentialHeld(db, identity), id === undefined ? undefined : eq(connectors.id, id)))
    .orderBy(connectors.id);
}

const oneConnector = (owner: string, id?: string): SQL | undefined => and(eq(connectors.owner, owner), id === undefined ? undefined : eq(connectors.id, id));

async function memberAssigned(db: Database, identity: MemberIdentity, id?: string): Promise<AssignedConnector[]> {
  const held = and(oneConnector(identity.owner, id), memberHeld(db, identity));
  if (identity.admin) {
    const rows = await db.select().from(connectors).where(held).orderBy(connectors.id);
    return rows.map((connector) => ({ connector, assignmentPolicy: null }));
  }
  return db
    .select({ connector: getTableColumns(connectors), assignmentPolicy: sql<string | null>`null`, grants: sql<(string | null)[]>`array_agg(${itemGrants.policy})` })
    .from(connectors)
    .innerJoin(itemGrants, and(eq(itemGrants.connector, connectors.id), grantReaches(db, identity.owner, identity.membership)))
    .where(held)
    .groupBy(connectors.id)
    .orderBy(connectors.id);
}

const assignedRows = (db: Database, identity: ConnectorCaller, id?: string): Promise<AssignedConnector[]> =>
  isMemberIdentity(identity) ? memberAssigned(db, identity, id) : assignedQuery(db, identity, id);

async function refreshIn(tx: Database, identity: ConnectorCaller, id: string, at: string, edit: (row: AssignedConnector) => Promise<ConnectorEdit>): Promise<void> {
  await editConnectorIn(tx, identity.owner, id, at, async (connector) => {
    const assigned = (await assignedRows(tx, identity, id))[0];
    if (assigned === undefined) return { change: {} };
    return edit({ ...assigned, connector });
  });
}

export interface BearerConnectors {
  bearer: Bearer | null;
  assigned: AssignedConnector[];
}

export async function bearerWithConnectors(db: Database, tokenHash: string): Promise<BearerConnectors> {
  const on = bearerSources(db, tokenHash);
  const rows = await db
    .select({ ...on.fields, connector: getTableColumns(connectors), assignmentPolicy: connectorAgents.policy })
    .from(BEARER_ROW)
    .leftJoin(on.box, JOINED)
    .leftJoin(on.key, JOINED)
    .leftJoin(on.member, JOINED)
    .leftJoin(connectorAgents, eq(connectorAgents.agent, on.agent))
    .leftJoin(connectors, and(eq(connectors.id, connectorAgents.connector), eq(connectors.owner, on.owner)))
    .orderBy(connectors.id);
  const assigned = rows.flatMap((row) => (row.connector === null ? [] : [{ connector: row.connector, assignmentPolicy: row.assignmentPolicy }]));
  return { bearer: rows[0] === undefined ? null : bearerOf(rows[0]), assigned };
}

export function connectorDeliveryStore(db: () => Database): ConnectorDeliveryStore {
  return {
    assigned: (identity) => assignedRows(db(), identity),
    refresh: async (identity, id, at, edit) => {
      try {
        await db().transaction((tx) => refreshIn(tx, identity, id, at, edit));
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404) throw err;
      }
    },
  };
}
