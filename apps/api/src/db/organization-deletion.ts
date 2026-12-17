import { asc, count, eq } from 'drizzle-orm';
import { getTableConfig, type PgColumn } from 'drizzle-orm/pg-core';
import type { Database } from './client.js';
import {
  agentKeys,
  agentLedgers,
  agentNonces,
  agentSessions,
  agentTokens,
  agents,
  awsConnections,
  awsExternalIds,
  chats,
  chatTags,
  chatViews,
  routines,
  connectorEvents,
  connectorSubscriptions,
  connectors,
  itemGrants,
  mcpApprovals,
  mcpCalls,
  memberTokens,
  memberships,
  memoryImports,
  memoryNotes,
  memoryReads,
  memoryStores,
  modelCalls,
  modelConnections,
  modelHosts,
  modelRoutes,
  modelWindows,
  oauthGrants,
  organizations,
  pushOutbox,
  roles,
  skillBlobs,
  skillSources,
  skillUses,
  skills,
  users,
} from './schema.js';

export const REFUSED_WHILE_HELD: PgColumn = agents.owner;

export const CLEARED: PgColumn = users.lastOrganization;

export const CASCADED: readonly PgColumn[] = [memberships.organization, chats.owner, chatTags.owner, chatViews.owner, routines.owner, skillSources.owner, skills.owner, skillBlobs.owner, memoryNotes.owner, memoryImports.owner, memoryReads.owner, memoryStores.owner, roles.owner, itemGrants.owner, memberTokens.owner, agentSessions.owner, agentLedgers.owner];

export const DELETED: readonly PgColumn[] = [
  connectors.owner,
  connectorSubscriptions.owner,
  connectorEvents.owner,
  agentKeys.owner,
  agentTokens.owner,
  agentNonces.owner,
  mcpApprovals.owner,
  mcpCalls.owner,
  skillUses.owner,
  modelConnections.owner,
  modelRoutes.owner,
  modelHosts.owner,
  modelCalls.owner,
  modelWindows.owner,
  oauthGrants.owner,
  pushOutbox.owner,
  awsConnections.owner,
  awsExternalIds.owner,
];

export const tableOf = (column: PgColumn): string => getTableConfig(column.table).name;

export interface OrganizationHoldings {
  organization: { id: string; slug: string; name: string | null };
  members: { email: string | null; name: string | null; role: string }[];
  agents: { id: string; name: string | null; kind: string }[];
  rows: Record<string, number>;
}

export interface OrganizationRemoval extends OrganizationHoldings {
  cleared: number;
}

export interface OrganizationDeletionStore {
  holdings: (id: string) => Promise<OrganizationHoldings | null>;
  remove: (id: string, check: (held: OrganizationHoldings) => void) => Promise<OrganizationRemoval | null>;
}

async function rowCount(db: Database, column: PgColumn, id: string): Promise<readonly [string, number]> {
  const rows = await db.select({ n: count() }).from(column.table).where(eq(column, id));
  return [tableOf(column), rows[0]?.n ?? 0];
}

async function organizationRow(db: Database, id: string, lock: boolean): Promise<OrganizationHoldings['organization'] | null> {
  const query = db.select({ id: organizations.id, slug: organizations.slug, name: organizations.name }).from(organizations).where(eq(organizations.id, id));
  const rows = lock ? await query.for('update') : await query;
  return rows[0] ?? null;
}

async function holdingsOf(db: Database, id: string, lock: boolean): Promise<OrganizationHoldings | null> {
  const organization = await organizationRow(db, id, lock);
  if (organization === null) return null;
  const members = await db
    .select({ email: users.email, name: users.name, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organization, id))
    .orderBy(asc(users.email), asc(users.id));
  const held = await db.select({ id: agents.id, name: agents.name, kind: agents.kind }).from(agents).where(eq(agents.owner, id)).orderBy(asc(agents.name), asc(agents.id));
  const counted = [];
  for (const column of [REFUSED_WHILE_HELD, ...CASCADED, ...DELETED]) counted.push(await rowCount(db, column, id));
  return { organization, members, agents: held, rows: Object.fromEntries(counted) };
}

async function removeOrganization(db: Database, id: string, check: (held: OrganizationHoldings) => void): Promise<OrganizationRemoval | null> {
  return db.transaction(async (tx) => {
    const held = await holdingsOf(tx, id, true);
    if (held === null) return null;
    check(held);
    for (const column of DELETED) await tx.delete(column.table).where(eq(column, id));
    const cleared = await tx.update(users).set({ lastOrganization: null }).where(eq(users.lastOrganization, id)).returning({ id: users.id });
    await tx.delete(organizations).where(eq(organizations.id, id));
    return { ...held, cleared: cleared.length };
  });
}

export function organizationDeletionStore(db: () => Database): OrganizationDeletionStore {
  return {
    holdings: (id) => holdingsOf(db(), id, false),
    remove: (id, check) => removeOrganization(db(), id, check),
  };
}
