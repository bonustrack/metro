import { parseId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { CALLS_PAGE, CALLS_PAGE_MAX, type CallCursor, type CallFilter, type CallView, type McpCallStore } from '@metro-labs/connectors/db/mcp-calls';

const WHOLE = /^\d{1,15}$/;
const CURSOR = /^(\d{1,15})(?::([A-Za-z0-9_-]{11}))?$/;
const CONNECTOR = /^[A-Za-z0-9_-]{1,128}$/;

interface ActivityCall {
  id: string;
  agent: string | null;
  user?: string;
  agentName?: string;
  connector: string | null;
  connectorKey: string;
  connectorName?: string;
  connectorUrl?: string;
  tool: string;
  toolTitle?: string;
  outcome: string;
  ms: number;
  at: number;
  kind: 'call' | 'event';
}

function whole(query: URLSearchParams, name: string): number | undefined {
  const raw = query.get(name);
  if (raw === null || raw === '') return undefined;
  if (!WHOLE.test(raw)) throw new ApiError(`${name} must be a whole number`, 400);
  return Number(raw);
}

function cursorOf(query: URLSearchParams): CallCursor | undefined {
  const raw = query.get('before');
  if (raw === null || raw === '') return undefined;
  const found = CURSOR.exec(raw);
  if (found === null) throw new ApiError('before must be a time in ms, or a time and a call id as <ms>:<id>', 400);
  return found[2] === undefined ? { at: Number(found[1]) } : { at: Number(found[1]), id: found[2] };
}

export function agentOf(query: URLSearchParams): string | undefined {
  const raw = query.get('agent');
  if (raw === null || raw === '') return undefined;
  const agent = parseId(raw);
  if (agent === null) throw new ApiError('agent must be an agent id', 400);
  return agent;
}

export interface CallSight {
  connectors: readonly string[];
  viewer: string;
  agents: readonly string[];
}

interface CallerFilter {
  agent?: string;
  people?: boolean;
}

export function callerOf(query: URLSearchParams): CallerFilter {
  const agent = agentOf(query);
  const raw = query.get('people');
  if (raw === null || raw === '') return agent === undefined ? {} : { agent };
  if (raw !== '1') throw new ApiError('people must be 1', 400);
  if (agent !== undefined) throw new ApiError('Choose an agent or people, not both', 400);
  return { people: true };
}

export function connectorOf(query: URLSearchParams): string | undefined {
  const raw = query.get('connector');
  if (raw === null || raw === '') return undefined;
  if (!CONNECTOR.test(raw)) throw new ApiError('connector must be a connector id, or the key of calls that named no connector of the agent', 400);
  return raw;
}

function activityFilter(query: URLSearchParams, sight: CallSight | undefined): CallFilter {
  const limit = Math.min(Math.max(1, whole(query, 'limit') ?? CALLS_PAGE), CALLS_PAGE_MAX);
  const since = whole(query, 'since');
  const before = cursorOf(query);
  const caller = callerOf(query);
  const connector = connectorOf(query);
  return {
    limit,
    ...(since === undefined ? {} : { since }),
    ...(before === undefined ? {} : { before }),
    ...caller,
    ...(connector === undefined ? {} : { connector }),
    ...sight,
  };
}

const named = (value: string | null): string | undefined => (value === null || value === '' ? undefined : value);

const titled = (row: CallView): string | null => (row.kind === 'event' || row.connectorUrl === null ? null : row.connector);

function activityCall(row: CallView, titles: Map<string, ReadonlyMap<string, string>>): ActivityCall {
  const agentName = named(row.agentName);
  const toolTitle = titled(row) === null ? undefined : titles.get(row.connector ?? '')?.get(row.tool);
  const connectorName = named(row.connectorName);
  const connectorUrl = named(row.connectorUrl);
  return {
    id: row.id,
    agent: row.agent,
    ...(row.userId === null ? {} : { user: row.userId }),
    ...(agentName === undefined ? {} : { agentName }),
    connector: row.connector,
    connectorKey: row.connectorKey,
    ...(connectorName === undefined ? {} : { connectorName }),
    ...(connectorUrl === undefined ? {} : { connectorUrl }),
    tool: row.tool,
    ...(toolTitle === undefined ? {} : { toolTitle }),
    outcome: row.outcome,
    ms: row.ms,
    at: row.at,
    kind: row.kind === 'event' ? 'event' : 'call',
  };
}

export async function connectorActivity(store: McpCallStore, owner: string, query: URLSearchParams, sight?: CallSight): Promise<{ calls: ActivityCall[] }> {
  const rows = await store.recent(owner, activityFilter(query, sight));
  const titles = await store.titles(rows.flatMap((row) => titled(row) ?? [])).catch((err: unknown) => {
    log.warn({ owner, err: errMsg(err) }, 'org-connectors: the tool titles could not be read, so the activity shows tool names');
    return new Map<string, ReadonlyMap<string, string>>();
  });
  return { calls: rows.map((row) => activityCall(row, titles)) };
}
