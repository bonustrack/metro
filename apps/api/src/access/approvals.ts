import { and, eq, inArray } from 'drizzle-orm';
import { isRecord } from '@metro-labs/core/is-record';
import { connectorKeys } from '@metro-labs/core/connector-keys';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE } from '@metro-labs/http/approval-rules';
import { answerPersonApproval, personApprovals, type ApprovalRow, type PersonScope } from '@metro-labs/connectors/db/mcp-approvals';
import { STORE_CONNECTOR_KEY, storeNames, storeOfConnector, storePreview } from '@metro-labs/connectors/db/memory-stores';
import { sealKey } from '@metro-labs/connectors/memory-model';
import type { Database } from '../db/client.js';
import { connectors, users } from '../db/schema.js';
import type { Caller } from '../roles/roles.js';
import type { AccessDeps } from './keys.js';

export interface OwnApproval {
  id: string;
  connector: string;
  connectorKey: string;
  connectorName: string | null;
  connectorUrl: string | null;
  tool: string;
  preview: string;
  requestedAt: number;
  requestedBy: string | null;
}

interface Known {
  key: string;
  name: string;
  url: string;
}

interface Names {
  connectors: Map<string, Known>;
  stores: Map<string, string>;
  people: Map<string, string>;
  key: Buffer | null;
}

const NO_SUCH = 'No pending approval has that id.';

const scopeOf = (caller: Caller): PersonScope => ({ owner: caller.owner, user: caller.session.role === 'admin' ? null : caller.session.userId });

async function connectorNames(db: Database, owner: string, ids: string[]): Promise<Map<string, Known>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: connectors.id, name: connectors.name, url: connectors.url }).from(connectors).where(and(eq(connectors.owner, owner), inArray(connectors.id, ids)));
  const keys = connectorKeys(rows);
  return new Map(rows.map((row) => [row.id, { key: keys.get(row.id) ?? row.id, name: row.name, url: row.url }]));
}

async function peopleNames(db: Database, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids));
  return new Map(rows.flatMap((row) => {
    const named = row.name?.trim() ?? '';
    const shown = named === '' ? (row.email ?? '') : named;
    return shown === '' ? [] : [[row.id, shown]];
  }));
}

async function namesOf(deps: AccessDeps, db: Database, owner: string, rows: readonly ApprovalRow[]): Promise<Names> {
  const stores = [...new Set(rows.flatMap((row) => storeOfConnector(row.connector) ?? []))];
  const plain = [...new Set(rows.flatMap((row) => (storeOfConnector(row.connector) === null ? [row.connector] : [])))];
  const askers = [...new Set(rows.flatMap((row) => row.userId ?? []))];
  const [connectorMap, storeMap, people] = await Promise.all([connectorNames(db, owner, plain), storeNames(db, owner, stores), peopleNames(db, askers)]);
  return { connectors: connectorMap, stores: storeMap, people, key: stores.length === 0 ? null : sealKey(deps) };
}

function previewOf(row: ApprovalRow, key: Buffer | null): string {
  if (storeOfConnector(row.connector) === null) return row.preview;
  if (key === null) return '';
  try {
    return storePreview(key, row);
  } catch (err) {
    log.warn({ owner: row.owner, id: row.id, err: errMsg(err) }, 'access: a memory collection approval preview could not be opened, so it shows none');
    return '';
  }
}

function itemOf(row: ApprovalRow, names: Names): Pick<OwnApproval, 'connectorKey' | 'connectorName' | 'connectorUrl'> {
  const store = storeOfConnector(row.connector);
  if (store !== null) return { connectorKey: STORE_CONNECTOR_KEY, connectorName: names.stores.get(store) ?? null, connectorUrl: null };
  const known = names.connectors.get(row.connector);
  return { connectorKey: known?.key ?? row.connector, connectorName: known?.name ?? null, connectorUrl: known?.url ?? null };
}

function viewOf(row: ApprovalRow, names: Names): OwnApproval {
  const requestedBy = row.userId === null ? null : (names.people.get(row.userId) ?? null);
  return { id: row.id, connector: row.connector, ...itemOf(row, names), tool: row.tool, preview: previewOf(row, names.key), requestedAt: row.requestedAt, requestedBy };
}

export async function ownApprovals(deps: AccessDeps, caller: Caller): Promise<{ approvals: OwnApproval[] }> {
  const db = deps.db();
  const rows = await personApprovals(db, scopeOf(caller), deps.now());
  if (rows.length === 0) return { approvals: [] };
  const names = await namesOf(deps, db, caller.owner, rows);
  return { approvals: rows.map((row) => viewOf(row, names)) };
}

function decisionOf(body: unknown): 'allow' | 'deny' {
  const decision = isRecord(body) ? body.decision : undefined;
  if (decision !== 'allow' && decision !== 'deny') throw new ApiError('decision must be allow or deny', 400);
  return decision;
}

export async function answerOwnApproval(deps: AccessDeps, caller: Caller, id: string, body: unknown): Promise<{ answered: true }> {
  if (!APPROVAL_ID_RE.test(id)) throw new ApiError(NO_SUCH, 404);
  const decision = decisionOf(body);
  if (!(await answerPersonApproval(deps.db(), scopeOf(caller), id, decision, deps.now()))) throw new ApiError(NO_SUCH, 404);
  log.info({ owner: caller.owner, id, decision, by: caller.session.userId }, 'access: an approval of a person was answered on metro.box');
  return { answered: true };
}
