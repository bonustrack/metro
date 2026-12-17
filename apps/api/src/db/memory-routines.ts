import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from './client.js';
import type { RoutineRow } from './routines.js';
import { agents, memberships, routines } from './schema.js';

const AT_ONCE = 100;

export interface WaitingAgent {
  id: string;
  owner: string;
  maker: string;
}

export async function agentsWithoutMemoryRoutine(db: Database): Promise<WaitingAgent[]> {
  const waiting = await db
    .select({ id: agents.id, owner: agents.owner })
    .from(agents)
    .where(and(eq(agents.kind, 'box'), isNull(agents.memoryRoutineAt)))
    .orderBy(asc(agents.addedAt), asc(agents.id))
    .limit(AT_ONCE);
  if (waiting.length === 0) return [];
  const owners = [...new Set(waiting.map((agent) => agent.owner))];
  const admins = await db
    .select({ organization: memberships.organization, user: memberships.userId })
    .from(memberships)
    .where(and(inArray(memberships.organization, owners), eq(memberships.role, 'admin')))
    .orderBy(asc(memberships.createdAt), asc(memberships.id));
  const first = new Map<string, string>();
  for (const admin of admins) if (!first.has(admin.organization)) first.set(admin.organization, admin.user);
  return waiting.flatMap((agent) => {
    const maker = first.get(agent.owner);
    return maker === undefined ? [] : [{ ...agent, maker }];
  });
}

export async function addMemoryRoutine(db: Database, row: RoutineRow, at: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const marked = await tx
      .update(agents)
      .set({ memoryRoutineAt: at })
      .where(and(eq(agents.id, row.agent), eq(agents.owner, row.owner), isNull(agents.memoryRoutineAt)))
      .returning({ id: agents.id });
    if (marked.length === 0) return false;
    await tx.insert(routines).values(row);
    return true;
  });
}
