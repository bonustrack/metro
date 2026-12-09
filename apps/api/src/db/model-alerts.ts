import { and, asc, eq, gt, gte, lte, notInArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { agents, modelCalls } from './schema.js';

const ALERT_WINDOW_MS = 24 * 3_600_000;
const ALERT_SETTLE_MS = 10 * 60_000;
const ALERT_FAILURES_MIN = 3;

const NOT_FAILED = ['ok', 'cancelled'];

export interface ModelAlert {
  agent: string;
  kind: 'model';
  since: number;
  reason: string;
  failures: number;
}

export async function modelAlerts(db: Database, owner: string, now: number): Promise<ModelAlert[]> {
  const from = now - ALERT_WINDOW_MS;
  const lastOk = db
    .select({ at: sql<number | null>`max(${modelCalls.at})`.as('last_ok_at') })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.agent, agents.id), eq(modelCalls.outcome, 'ok'), gte(modelCalls.at, from)))
    .as('last_ok');
  const failing = db
    .select({
      since: sql<number | null>`min(${modelCalls.at})::float8`.as('since'),
      failures: sql<number>`count(*)::float8`.as('failures'),
      reason: sql<string | null>`mode() within group (order by ${modelCalls.outcome})`.as('reason'),
    })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.agent, agents.id), notInArray(modelCalls.outcome, NOT_FAILED), gt(modelCalls.at, sql`coalesce(${lastOk.at}, ${from - 1})`)))
    .as('failing');
  const rows = await db
    .select({ agent: agents.id, since: failing.since, failures: failing.failures, reason: failing.reason })
    .from(agents)
    .crossJoinLateral(lastOk)
    .crossJoinLateral(failing)
    .where(and(eq(agents.owner, owner), gte(failing.failures, ALERT_FAILURES_MIN), lte(failing.since, now - ALERT_SETTLE_MS)))
    .orderBy(asc(failing.since), asc(agents.id));
  return rows.flatMap((row) => (row.since === null || row.reason === null ? [] : [{ agent: row.agent, kind: 'model' as const, since: row.since, reason: row.reason, failures: row.failures }]));
}
