import { and, asc, eq, exists, inArray, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { Database } from './database.js';
import { grantReaches } from './member-access.js';
import { memberships } from './member-schema.js';
import { itemGrants } from './role-schema.js';
import { agents } from './schema.js';

const ONE = { one: sql`1` };

export const agentGranted = (db: Database, owner: string, membership: string | SQLWrapper, agent: string | SQLWrapper): SQL =>
  exists(db.select(ONE).from(itemGrants).where(and(eq(itemGrants.agent, agent), grantReaches(db, owner, membership))));

export const seatReachesAgent = (db: Database, owner: string, agent: string | SQLWrapper): SQL => or(eq(memberships.role, 'admin'), agentGranted(db, owner, memberships.id, agent)) ?? sql`false`;

export const userReachesAgent = (db: Database, owner: string, user: string, agent: SQLWrapper): SQL =>
  exists(db.select(ONE).from(memberships).where(and(eq(memberships.organization, owner), eq(memberships.userId, user), seatReachesAgent(db, owner, agent))));

export async function usersReachingAgents(db: Database, owner: string, all: readonly string[], users: readonly string[]): Promise<Set<string>> {
  if (users.length === 0) return new Set();
  const rows = await db
    .select({ user: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.organization, owner), inArray(memberships.userId, [...new Set(users)]), ...all.map((agent) => seatReachesAgent(db, owner, agent))));
  return new Set(rows.map((row) => row.user));
}

export const mayUseAgent = async (db: Database, owner: string, agent: string, user: string): Promise<boolean> => (await usersReachingAgents(db, owner, [agent], [user])).has(user);

export async function agentsReached(db: Database, owner: string, user: string): Promise<string[]> {
  const rows = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.owner, owner), userReachesAgent(db, owner, user, agents.id))).orderBy(asc(agents.id));
  return rows.map((row) => row.id);
}
