import { and, eq } from 'drizzle-orm';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE } from '@metro-labs/http/approval-rules';
import type { Session } from '@metro-labs/http/user-token';
import { keyAsker } from '@metro-labs/core/approval-fields';
import { connectorKeys } from '@metro-labs/core/connector-keys';
import { agentTokenLabels, createAgentToken, listAgentTokens, revokeAgentToken, setAgentTokenScopes, TOKEN_LABEL_MAX, TOKEN_SCOPES, type AgentTokenRow, type TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import { approvalStore, type ApprovalRow } from '@metro-labs/connectors/db/mcp-approvals';
import { STORE_CONNECTOR_KEY, storeNames, storeOfConnector, storePreview } from '@metro-labs/connectors/db/memory-stores';
import { sealKey } from '@metro-labs/connectors/memory-model';
import { agents, connectorAgents, connectors } from '../db/schema.js';
import { accessOf, mayAgent, mayConnector, mayStore, type Access } from '../roles/access.js';

export interface RemoteDeps {
  db: () => Database;
  now: () => number;
  seal: () => Buffer | null;
}

interface TokenView {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  scopes: TokenScope[];
}

interface ApprovalView {
  id: string;
  connector: string;
  connectorKey: string;
  connectorName: string | null;
  connectorUrl: string | null;
  tool: string;
  preview: string;
  requestedAt: number;
  requestedBy?: string;
}

const tokenView = (row: AgentTokenRow): TokenView => ({ id: row.id, label: row.label, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt, revokedAt: row.revokedAt, scopes: TOKEN_SCOPES.filter((scope) => row.scopes.includes(scope)) });

const noAgent = (): ApiError => new ApiError('no such agent', 404);

async function agentKind(db: Database, owner: string, agent: string): Promise<string> {
  const rows = await db.select({ kind: agents.kind }).from(agents).where(and(eq(agents.id, agent), eq(agents.owner, owner))).limit(1);
  const row = rows[0];
  if (row === undefined) throw noAgent();
  return row.kind;
}

async function remoteAgent(db: Database, owner: string, agent: string): Promise<void> {
  if ((await agentKind(db, owner, agent)) !== 'remote') throw new ApiError('This agent has its own server. Answer its approvals on its page, where its server keeps them.', 409);
}

function labelOf(body: unknown): string {
  const raw = isRecord(body) && typeof body.label === 'string' ? body.label : '';
  const label = raw.replace(/[\p{Cc}]/gu, '').trim();
  if (label === '' || label.length > TOKEN_LABEL_MAX) throw new ApiError(`Give the key a name of 1 to ${String(TOKEN_LABEL_MAX)} characters.`, 400);
  return label;
}

const SCOPES_HINT = `Give the key access to connectors, the gateway, memory, or several of them: "scopes" is a list taken from ${TOKEN_SCOPES.map((scope) => `"${scope}"`).join(', ')}.`;

function scopesOf(body: unknown, fallback: TokenScope[] | null): TokenScope[] {
  const raw = isRecord(body) ? body.scopes : undefined;
  if (raw === undefined && fallback !== null) return fallback;
  if (!Array.isArray(raw) || raw.length === 0 || raw.some((scope) => !(TOKEN_SCOPES as readonly unknown[]).includes(scope))) throw new ApiError(SCOPES_HINT, 400);
  return TOKEN_SCOPES.filter((scope) => raw.includes(scope));
}

export async function agentTokens(deps: RemoteDeps, session: Session, owner: string, agent: string): Promise<{ tokens: TokenView[] }> {
  const db = deps.db();
  if (!mayAgent(await accessOf(db, session), agent)) throw noAgent();
  await agentKind(db, owner, agent);
  return { tokens: (await listAgentTokens(db, owner, agent)).map(tokenView) };
}

export async function newAgentToken(deps: RemoteDeps, session: Session, owner: string, agent: string, body: unknown): Promise<{ token: TokenView; key: string }> {
  const label = labelOf(body);
  const scopes = scopesOf(body, ['connectors']);
  const made = await createAgentToken(deps.db(), { owner, agent, label, createdBy: session.userId, now: deps.now(), scopes });
  log.info({ owner, agent, token: made.row.id, scopes, by: session.userId }, 'agents: an access key was created');
  return { token: tokenView(made.row), key: made.token };
}

export async function changeAgentToken(deps: RemoteDeps, session: Session, owner: string, agent: string, id: string, body: unknown): Promise<{ token: TokenView }> {
  const scopes = scopesOf(body, null);
  const row = await setAgentTokenScopes(deps.db(), owner, agent, id, scopes);
  log.info({ owner, agent, token: id, scopes, by: session.userId }, 'agents: the scopes of an access key changed');
  return { token: tokenView(row) };
}

export async function dropAgentToken(deps: RemoteDeps, session: Session, owner: string, agent: string, id: string): Promise<{ token: TokenView }> {
  const row = await revokeAgentToken(deps.db(), owner, agent, id, deps.now());
  log.info({ owner, agent, token: id, by: session.userId }, 'agents: an access key was revoked');
  return { token: tokenView(row) };
}

async function assignedKeys(db: Database, owner: string, agent: string): Promise<Map<string, { key: string; name: string; url: string }>> {
  const rows = await db
    .select({ id: connectors.id, name: connectors.name, url: connectors.url })
    .from(connectorAgents)
    .innerJoin(connectors, and(eq(connectors.id, connectorAgents.connector), eq(connectors.owner, owner)))
    .where(eq(connectorAgents.agent, agent));
  const keys = connectorKeys(rows);
  return new Map(rows.map((row) => [row.id, { key: keys.get(row.id) ?? row.id, name: row.name, url: row.url }]));
}

const askerOf = (row: ApprovalRow, labels: Map<string, string>): { requestedBy?: string } =>
  row.origin === 'key' ? { requestedBy: keyAsker(row.token === null ? null : labels.get(row.token)) } : {};

interface Known {
  connectors: Map<string, { key: string; name: string; url: string }>;
  stores: Map<string, string>;
  key: Buffer | null;
}

function openedPreview(row: ApprovalRow, key: Buffer | null): string {
  if (key === null) return '';
  try {
    return storePreview(key, row);
  } catch (err) {
    log.warn({ owner: row.owner, agent: row.agent, id: row.id, err: errMsg(err) }, 'agents: a memory collection approval preview could not be opened, so it shows none');
    return '';
  }
}

function storeApproval(row: ApprovalRow, store: string, known: Known, labels: Map<string, string>): ApprovalView {
  const preview = openedPreview(row, known.key);
  return { id: row.id, connector: row.connector, connectorKey: STORE_CONNECTOR_KEY, connectorName: known.stores.get(store) ?? null, connectorUrl: null, tool: row.tool, preview, requestedAt: row.requestedAt, ...askerOf(row, labels) };
}

function approvalView(row: ApprovalRow, known: Known, labels: Map<string, string>): ApprovalView {
  const store = storeOfConnector(row.connector);
  if (store !== null) return storeApproval(row, store, known, labels);
  const connector = known.connectors.get(row.connector);
  return { id: row.id, connector: row.connector, connectorKey: connector?.key ?? row.connector, connectorName: connector?.name ?? null, connectorUrl: connector?.url ?? null, tool: row.tool, preview: row.preview, requestedAt: row.requestedAt, ...askerOf(row, labels) };
}

async function knownOf(deps: RemoteDeps, db: Database, owner: string, agent: string, rows: readonly ApprovalRow[]): Promise<Known> {
  const stores = rows.flatMap((row) => {
    const store = storeOfConnector(row.connector);
    return store === null ? [] : [store];
  });
  return { connectors: await assignedKeys(db, owner, agent), stores: await storeNames(db, owner, stores), key: stores.length === 0 ? null : sealKey(deps) };
}

export function mayAnswer(access: Access, row: Pick<ApprovalRow, 'connector'>): boolean {
  const store = storeOfConnector(row.connector);
  return store === null ? mayConnector(access, row.connector) : mayStore(access, store);
}

async function shownApprovals(deps: RemoteDeps, db: Database, session: Session, identity: { owner: string; agent: string }): Promise<ApprovalRow[]> {
  const access = await accessOf(db, session);
  if (!mayAgent(access, identity.agent)) throw noAgent();
  return (await approvalStore(() => db).pending(identity, deps.now())).filter((row) => mayAnswer(access, row));
}

export async function agentApprovals(deps: RemoteDeps, session: Session, owner: string, agent: string): Promise<{ approvals: ApprovalView[] }> {
  const db = deps.db();
  await remoteAgent(db, owner, agent);
  const rows = await shownApprovals(deps, db, session, { agent, owner });
  if (rows.length === 0) return { approvals: [] };
  const known = await knownOf(deps, db, owner, agent, rows);
  const labels = await agentTokenLabels(db, { agent, owner }, rows.flatMap((row) => (row.origin === 'key' && row.token !== null ? [row.token] : [])));
  return { approvals: rows.map((row) => approvalView(row, known, labels)) };
}

function decisionOf(body: unknown): 'allow' | 'deny' {
  const decision = isRecord(body) ? body.decision : undefined;
  if (decision !== 'allow' && decision !== 'deny') throw new ApiError('decision must be allow or deny', 400);
  return decision;
}

export async function answerAgentApproval(deps: RemoteDeps, session: Session, owner: string, agent: string, id: string, body: unknown): Promise<{ ok: true }> {
  if (!APPROVAL_ID_RE.test(id)) throw new ApiError('No pending approval has that id.', 404);
  const decision = decisionOf(body);
  const db = deps.db();
  await remoteAgent(db, owner, agent);
  const shown = session.role === 'admin' || (await shownApprovals(deps, db, session, { agent, owner })).some((row) => row.id === id);
  if (!shown || !(await approvalStore(() => db).answer({ agent, owner }, id, decision, deps.now()))) throw new ApiError('No pending approval has that id.', 404);
  log.info({ owner, agent, id, decision, by: session.userId }, 'agents: an approval was answered on metro.box');
  return { ok: true };
}
