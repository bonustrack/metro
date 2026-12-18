import { and, eq, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { approvalId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_PENDING_MAX, APPROVAL_TTL_MS, APPROVAL_USE_MS, TOO_MANY_PENDING } from '@metro-labs/http/approval-rules';
import type { McpDecision } from '@metro-labs/http/mcp-server-protocol';
import { agentTokenLabels } from './agent-tokens.js';
import type { Database } from './database.js';
import { mcpApprovals } from './schema.js';

export const REDELIVER_MS = 60_000;
export const APPROVAL_KEEP_MS = 7 * 24 * 60 * 60_000;

const ID_TRIES = 8;

export type ApprovalRow = typeof mcpApprovals.$inferSelect;

export interface DeliveredApproval extends ApprovalRow {
  keyLabel: string | null;
}

export interface ApprovalAgent {
  agent: string;
  owner: string;
}

interface ApprovalPerson {
  user: string;
  owner: string;
}

type ApprovalCaller = ApprovalAgent | ApprovalPerson;

export interface ApprovalRequest {
  connector: string;
  tool: string;
  digest: string;
  preview: string;
  token?: string;
}

type Redeemed = 'used' | 'denied' | 'invalid';

export interface RequestedApproval {
  id: string;
  created: boolean;
}

export interface ApprovalStore {
  request: (identity: ApprovalCaller, request: ApprovalRequest, now: number) => Promise<RequestedApproval>;
  redeem: (identity: ApprovalCaller, id: string, request: ApprovalRequest, now: number) => Promise<Redeemed>;
  deliver: (identity: ApprovalAgent, now: number) => Promise<DeliveredApproval[]>;
  deliverable: (agents: readonly ApprovalAgent[], now: number) => Promise<ApprovalAgent[]>;
  answer: (identity: ApprovalAgent, id: string, decision: McpDecision, now: number) => Promise<boolean>;
  pending: (identity: ApprovalAgent, now: number) => Promise<ApprovalRow[]>;
}

const mine = (identity: ApprovalCaller): SQL | undefined =>
  'agent' in identity ? and(eq(mcpApprovals.agent, identity.agent), eq(mcpApprovals.owner, identity.owner)) : and(eq(mcpApprovals.userId, identity.user), isNull(mcpApprovals.agent), eq(mcpApprovals.owner, identity.owner));

const askerOf = (identity: ApprovalCaller): { agent: string | null; userId: string | null } => ('agent' in identity ? { agent: identity.agent, userId: null } : { agent: null, userId: identity.user });

const sameCall = (identity: ApprovalCaller, request: ApprovalRequest) =>
  and(mine(identity), eq(mcpApprovals.connector, request.connector), eq(mcpApprovals.tool, request.tool), eq(mcpApprovals.argsDigest, request.digest));

const sameCaller = (request: ApprovalRequest) => (request.token === undefined ? isNull(mcpApprovals.token) : eq(mcpApprovals.token, request.token));

async function expire(db: Database, identity: ApprovalCaller, now: number): Promise<void> {
  await db
    .update(mcpApprovals)
    .set({ state: 'expired', answeredAt: now })
    .where(and(mine(identity), eq(mcpApprovals.state, 'pending'), lt(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS)));
}

async function pendingId(db: Database, identity: ApprovalCaller, request: ApprovalRequest): Promise<string | null> {
  const rows = await db.select({ id: mcpApprovals.id }).from(mcpApprovals).where(and(sameCall(identity, request), eq(mcpApprovals.state, 'pending'), sameCaller(request))).limit(1);
  return rows[0]?.id ?? null;
}

async function insertPending(db: Database, identity: ApprovalCaller, request: ApprovalRequest, now: number): Promise<RequestedApproval> {
  const caller = request.token === undefined ? { origin: 'box', token: null } : { origin: 'key', token: request.token };
  for (let attempt = 0; attempt < ID_TRIES; attempt += 1) {
    const row = { id: approvalId(), owner: identity.owner, ...askerOf(identity), connector: request.connector, tool: request.tool, argsDigest: request.digest, preview: request.preview, state: 'pending', requestedAt: now, answeredAt: null, deliveredAt: null, ...caller };
    const inserted = (await db.insert(mcpApprovals).values(row).onConflictDoNothing().returning({ id: mcpApprovals.id }))[0]?.id;
    if (inserted !== undefined) return { id: inserted, created: true };
    const held = await pendingId(db, identity, request);
    if (held !== null) return { id: held, created: false };
  }
  throw new ApiError('Metro could not record the approval request. Try again.', 503);
}

async function waitingFor(db: Database, identity: ApprovalCaller, call: ApprovalRequest, now: number): Promise<{ held: string | null; waiting: number }> {
  const same = and(eq(mcpApprovals.connector, call.connector), eq(mcpApprovals.tool, call.tool), eq(mcpApprovals.argsDigest, call.digest), sameCaller(call));
  const rows = await db
    .select({ held: sql<string | null>`max(${mcpApprovals.id}) filter (where ${same})`, waiting: sql<number>`count(*)`.mapWith(Number) })
    .from(mcpApprovals)
    .where(and(mine(identity), eq(mcpApprovals.state, 'pending'), gte(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS)));
  return { held: rows[0]?.held ?? null, waiting: rows[0]?.waiting ?? 0 };
}

async function request(db: Database, identity: ApprovalCaller, call: ApprovalRequest, now: number): Promise<RequestedApproval> {
  const [, { held, waiting }] = await Promise.all([expire(db, identity, now), waitingFor(db, identity, call, now)]);
  if (held !== null) return { id: held, created: false };
  if (waiting >= APPROVAL_PENDING_MAX) throw new ApiError(TOO_MANY_PENDING, 429);
  return insertPending(db, identity, call, now);
}

async function redeem(db: Database, identity: ApprovalCaller, id: string, call: ApprovalRequest, now: number): Promise<Redeemed> {
  const used = await db
    .update(mcpApprovals)
    .set({ state: 'used' })
    .where(and(eq(mcpApprovals.id, id), sameCall(identity, call), eq(mcpApprovals.state, 'allow'), gte(mcpApprovals.answeredAt, now - APPROVAL_USE_MS)))
    .returning({ id: mcpApprovals.id });
  if (used.length > 0) return 'used';
  const denied = await db.select({ id: mcpApprovals.id }).from(mcpApprovals).where(and(eq(mcpApprovals.id, id), sameCall(identity, call), eq(mcpApprovals.state, 'deny'))).limit(1);
  return denied.length > 0 ? 'denied' : 'invalid';
}

const undelivered = (now: number): SQL | undefined => and(eq(mcpApprovals.state, 'pending'), or(isNull(mcpApprovals.deliveredAt), lt(mcpApprovals.deliveredAt, now - REDELIVER_MS)));

async function deliver(db: Database, identity: ApprovalAgent, now: number): Promise<DeliveredApproval[]> {
  await expire(db, identity, now);
  const due = and(mine(identity), undelivered(now));
  const rows = await db.update(mcpApprovals).set({ deliveredAt: now }).where(due).returning();
  const labels = await agentTokenLabels(db, identity, rows.flatMap((row) => (row.token === null ? [] : [row.token])));
  return rows.map((row) => ({ ...row, keyLabel: row.token === null ? null : (labels.get(row.token) ?? null) })).sort((a, b) => a.requestedAt - b.requestedAt);
}

async function deliverable(db: Database, agents: readonly ApprovalAgent[], now: number): Promise<ApprovalAgent[]> {
  if (agents.length === 0) return [];
  const rows = await db
    .selectDistinct({ agent: mcpApprovals.agent, owner: mcpApprovals.owner })
    .from(mcpApprovals)
    .where(and(inArray(mcpApprovals.agent, agents.map((one) => one.agent)), undelivered(now), gte(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS)));
  return rows.flatMap((row) => (row.agent === null ? [] : [{ agent: row.agent, owner: row.owner }]));
}

async function pending(db: Database, identity: ApprovalAgent, now: number): Promise<ApprovalRow[]> {
  const live = and(mine(identity), eq(mcpApprovals.state, 'pending'), gte(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS));
  return db.select().from(mcpApprovals).where(live).orderBy(mcpApprovals.requestedAt, mcpApprovals.id).limit(APPROVAL_PENDING_MAX);
}

async function answer(db: Database, identity: ApprovalAgent, id: string, decision: McpDecision, now: number): Promise<boolean> {
  await expire(db, identity, now);
  const rows = await db
    .update(mcpApprovals)
    .set({ state: decision, answeredAt: now })
    .where(and(eq(mcpApprovals.id, id), mine(identity), eq(mcpApprovals.state, 'pending')))
    .returning({ id: mcpApprovals.id });
  return rows.length > 0;
}

export interface PersonScope {
  owner: string;
  user: string | null;
}

const personRows = (scope: PersonScope): SQL | undefined =>
  and(eq(mcpApprovals.owner, scope.owner), isNull(mcpApprovals.agent), scope.user === null ? isNotNull(mcpApprovals.userId) : eq(mcpApprovals.userId, scope.user));

export async function personApprovals(db: Database, scope: PersonScope, now: number): Promise<ApprovalRow[]> {
  const live = and(personRows(scope), eq(mcpApprovals.state, 'pending'), gte(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS));
  return db.select().from(mcpApprovals).where(live).orderBy(mcpApprovals.requestedAt, mcpApprovals.id).limit(APPROVAL_PENDING_MAX * 10);
}

export async function answerPersonApproval(db: Database, scope: PersonScope, id: string, decision: McpDecision, now: number): Promise<boolean> {
  const live = and(eq(mcpApprovals.id, id), personRows(scope), eq(mcpApprovals.state, 'pending'), gte(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS));
  const rows = await db.update(mcpApprovals).set({ state: decision, answeredAt: now }).where(live).returning({ id: mcpApprovals.id });
  return rows.length > 0;
}

const SETTLED = ['allow', 'deny', 'used', 'expired'];

export async function pruneApprovals(db: Database, now: number): Promise<number> {
  const lastChange = sql<number>`coalesce(${mcpApprovals.answeredAt}, ${mcpApprovals.requestedAt})`;
  const removed = await db
    .delete(mcpApprovals)
    .where(or(
      and(inArray(mcpApprovals.state, SETTLED), lt(lastChange, now - APPROVAL_KEEP_MS)),
      and(eq(mcpApprovals.state, 'pending'), lt(mcpApprovals.requestedAt, now - APPROVAL_TTL_MS - APPROVAL_KEEP_MS)),
    ))
    .returning({ id: mcpApprovals.id });
  return removed.length;
}

export function approvalStore(db: () => Database): ApprovalStore {
  return {
    request: (identity, call, now) => request(db(), identity, call, now),
    redeem: (identity, id, call, now) => redeem(db(), identity, id, call, now),
    deliver: (identity, now) => deliver(db(), identity, now),
    deliverable: (agents, now) => deliverable(db(), agents, now),
    answer: (identity, id, decision, now) => answer(db(), identity, id, decision, now),
    pending: (identity, now) => pending(db(), identity, now),
  };
}
