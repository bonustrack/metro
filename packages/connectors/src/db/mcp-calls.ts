import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';
import { agents, connectors, mcpCalls } from './schema.js';
import { callerName } from './member-names.js';
import { callStats, connectorGroup, type CallStats, type StatsScope } from './mcp-call-stats.js';
import { toolTitleReader, type ToolTitles } from './connector-tools.js';

export type McpCallRow = typeof mcpCalls.$inferSelect;

export type CallKind = 'call' | 'event';

export type NewMcpCall = Omit<McpCallRow, 'agentName' | 'kind'> & { kind?: CallKind };

export const CALLS_PAGE = 50;
export const CALLS_PAGE_MAX = 200;
export const CALL_NAME_MAX = 256;

export interface CallCursor {
  at: number;
  id?: string;
}

export interface CallFilter {
  limit: number;
  since?: number;
  before?: CallCursor;
  agent?: string;
  people?: boolean;
  connector?: string;
  connectors?: readonly string[];
  viewer?: string;
  agents?: readonly string[];
}

export interface CallView {
  id: string;
  agent: string | null;
  userId: string | null;
  agentName: string | null;
  connector: string | null;
  connectorKey: string;
  connectorName: string | null;
  connectorUrl: string | null;
  tool: string;
  outcome: string;
  ms: number;
  at: number;
  kind: string;
}

export interface McpCallStore {
  recent: (owner: string, filter: CallFilter) => Promise<CallView[]>;
  stats: (scope: StatsScope) => Promise<CallStats>;
  titles: ToolTitles;
}

export async function recordCall(db: Database, row: NewMcpCall): Promise<void> {
  await db.insert(mcpCalls).values({ ...row, agentName: callerName(row, CALL_NAME_MAX) });
}

function beforeOf(cursor: CallCursor | undefined): SQL | undefined {
  if (cursor === undefined) return undefined;
  if (cursor.id === undefined) return lt(mcpCalls.at, cursor.at);
  return sql`(${mcpCalls.at}, ${mcpCalls.id}) < (${cursor.at}, ${cursor.id})`;
}

async function recentCalls(db: Database, owner: string, filter: CallFilter): Promise<CallView[]> {
  const limit = Math.min(Math.max(1, Math.floor(filter.limit)), CALLS_PAGE_MAX);
  const scope = and(
    eq(mcpCalls.owner, owner),
    filter.since === undefined ? undefined : gte(mcpCalls.at, filter.since),
    beforeOf(filter.before),
    filter.agent === undefined ? undefined : eq(mcpCalls.agent, filter.agent),
    filter.people === true ? isNotNull(mcpCalls.userId) : undefined,
    filter.connector === undefined ? undefined : sql`${connectorGroup} = ${filter.connector}`,
    filter.connectors === undefined ? undefined : inArray(mcpCalls.connector, [...filter.connectors]),
    filter.viewer === undefined ? undefined : or(isNull(mcpCalls.userId), eq(mcpCalls.userId, filter.viewer)),
    filter.agents === undefined ? undefined : or(isNull(mcpCalls.agent), inArray(mcpCalls.agent, [...filter.agents])),
  );
  return db
    .select({
      id: mcpCalls.id,
      agent: mcpCalls.agent,
      userId: mcpCalls.userId,
      agentName: sql<string | null>`coalesce(${agents.name}, ${agents.host}, ${mcpCalls.agentName})`,
      connector: mcpCalls.connector,
      connectorKey: mcpCalls.connectorKey,
      connectorName: sql<string | null>`coalesce(${connectors.name}, ${mcpCalls.connectorName})`,
      connectorUrl: connectors.url,
      tool: mcpCalls.tool,
      outcome: mcpCalls.outcome,
      ms: mcpCalls.ms,
      at: mcpCalls.at,
      kind: mcpCalls.kind,
    })
    .from(mcpCalls)
    .leftJoin(agents, and(eq(agents.id, mcpCalls.agent), eq(agents.owner, owner)))
    .leftJoin(connectors, and(eq(connectors.id, mcpCalls.connector), eq(connectors.owner, owner)))
    .where(scope)
    .orderBy(desc(mcpCalls.at), desc(mcpCalls.id))
    .limit(limit);
}

export function mcpCallStore(db: () => Database): McpCallStore {
  return { recent: (owner, filter) => recentCalls(db(), owner, filter), stats: (scope) => callStats(db(), scope), titles: toolTitleReader(db) };
}
