import { randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { pgTable } from 'drizzle-orm/pg-core';
import { newId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { AGENT_TOKENS_MAX, tokenHashOf } from './agent-tokens.js';
import type { Database } from './database.js';
import { isNotMigrated } from './errors.js';
import { GATEWAY_NOT_SHARED, requireSeatGateway, seatHasGateway } from './member-access.js';
import { checkMemberRoom } from './member-tokens.js';
import { agents, agentTokens, oauthGrantAccessColumns, oauthGrantColumns, oauthGrants } from './schema.js';

export const GRANT_REQUEST_MS = 15 * 60_000;
export const GRANT_CODE_MS = 5 * 60_000;
export const GRANTS_OPEN_MAX = 5000;

export const GRANT_SCOPES = ['connectors', 'memory'] as const;

export type GrantScope = (typeof GRANT_SCOPES)[number] | 'gateway';

export type RequestedScopes = readonly ['gateway'];

export const GATEWAY_ONLY: RequestedScopes = ['gateway'];

export type OauthGrantRow = typeof oauthGrants.$inferSelect;

const beforeScopes = pgTable('oauth_grants', oauthGrantColumns());

const beforeRequested = pgTable('oauth_grants', { ...oauthGrantColumns(), ...oauthGrantAccessColumns() });

type TakenGrant = typeof beforeRequested.$inferSelect;

export interface GrantRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  requested?: RequestedScopes | null;
}

export type GrantHolder = { agent: string; membership?: undefined } | { membership: string; agent?: undefined };

export type GrantApproval = GrantHolder & {
  id: string;
  owner: string;
  by: string;
  now: number;
  scopes: readonly GrantScope[];
};

export type ApprovedGrant = GrantHolder & {
  owner: string;
  createdBy: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: GrantScope[];
};

const gone = (): ApiError => new ApiError('This sign-in request is no longer open. Start again from the app.', 404);

export function grantScopesOf(stored: readonly string[] | null | undefined): GrantScope[] {
  const held = stored ?? [];
  return held.includes('gateway') ? [...GATEWAY_ONLY] : GRANT_SCOPES.filter((scope) => scope === 'connectors' || held.includes(scope));
}

function approvedScopes(requested: readonly string[] | null, approved: readonly GrantScope[]): GrantScope[] {
  const gateway = approved.includes('gateway');
  if (requested === null && gateway) throw new ApiError("This app did not ask to use the organization's AI models.", 400);
  if (requested !== null && (!gateway || approved.length !== 1)) throw new ApiError("This app asked only to use the organization's AI models. Reload the page and try again.", 400);
  return grantScopesOf(approved);
}

export function redirectWith(uri: string, params: Record<string, string | null>): string {
  const url = new URL(uri);
  for (const [name, value] of Object.entries(params)) if (value !== null) url.searchParams.set(name, value);
  return url.toString();
}

async function insertRequested(db: Database, row: typeof oauthGrants.$inferInsert): Promise<void> {
  try {
    await db.insert(oauthGrants).values(row);
  } catch (err) {
    if (isNotMigrated(err)) throw new ApiError('Metro cannot connect apps to AI models yet. Try again in a few minutes.', 503);
    throw err;
  }
}

export async function openGrant(db: Database, request: GrantRequest, now: number): Promise<string> {
  await db.delete(oauthGrants).where(lt(oauthGrants.expiresAt, now));
  if ((await db.$count(oauthGrants, isNull(oauthGrants.codeHash))) >= GRANTS_OPEN_MAX) throw new ApiError('Too many sign-ins are waiting on Metro right now. Try again in a few minutes.', 503);
  const { requested = null, ...asked } = request;
  const row = { id: newId(), ...asked, createdAt: now, expiresAt: now + GRANT_REQUEST_MS };
  if (requested === null) await db.insert(beforeScopes).values(row);
  else await insertRequested(db, { ...row, requested: [...requested] });
  return row.id;
}

const pendingOf = (id: string, now: number) => and(eq(oauthGrants.id, id), isNull(oauthGrants.codeHash), gt(oauthGrants.expiresAt, now));

export async function pendingGrant(db: Database, id: string, now: number): Promise<OauthGrantRow | null> {
  const rows = await db.select().from(oauthGrants).where(pendingOf(id, now)).limit(1);
  return rows[0] ?? null;
}

async function checkAgent(tx: Database, owner: string, agent: string): Promise<void> {
  const rows = await tx.select({ id: agents.id }).from(agents).where(and(eq(agents.id, agent), eq(agents.owner, owner))).limit(1);
  if (rows[0] === undefined) throw new ApiError('no such agent', 404);
  const live = await tx.$count(agentTokens, and(eq(agentTokens.agent, agent), eq(agentTokens.owner, owner), isNull(agentTokens.revokedAt)));
  if (live >= AGENT_TOKENS_MAX) throw new ApiError(`This agent already has ${String(AGENT_TOKENS_MAX)} access keys. Revoke one on its page first.`, 409);
}

async function approveIn(tx: Database, approval: GrantApproval): Promise<string> {
  const rows = await tx.select().from(oauthGrants).where(pendingOf(approval.id, approval.now)).for('update');
  const row = rows[0];
  if (row === undefined) throw gone();
  const scopes = approvedScopes(row.requested, approval.scopes);
  if (approval.agent !== undefined) await checkAgent(tx, approval.owner, approval.agent);
  else {
    await checkMemberRoom(tx, approval.owner, approval.membership);
    if (scopes.includes('gateway')) await requireSeatGateway(tx, approval.owner, approval.membership);
  }
  const code = `mcc_${randomBytes(32).toString('base64url')}`;
  await tx
    .update(oauthGrants)
    .set({ owner: approval.owner, agent: approval.agent ?? null, membership: approval.membership ?? null, createdBy: approval.by, codeHash: tokenHashOf(code), expiresAt: approval.now + GRANT_CODE_MS, scopes })
    .where(eq(oauthGrants.id, row.id));
  return redirectWith(row.redirectUri, { code, state: row.state });
}

export function approveGrant(db: Database, approval: GrantApproval): Promise<string> {
  return db.transaction((tx) => approveIn(tx, approval));
}

export interface GrantRefusal {
  id: string;
  owner: string;
  membership: string | null;
  now: number;
}

async function refusalReason(db: Database, row: OauthGrantRow, refusal: GrantRefusal): Promise<string> {
  const shared = row.requested === null || refusal.membership === null || (await seatHasGateway(db, refusal.owner, refusal.membership));
  return shared ? 'The person declined in Metro.' : GATEWAY_NOT_SHARED;
}

export async function denyGrant(db: Database, refusal: GrantRefusal): Promise<string> {
  const row = await pendingGrant(db, refusal.id, refusal.now);
  if (row === null) throw gone();
  const reason = await refusalReason(db, row, refusal);
  const dropped = await db.delete(oauthGrants).where(pendingOf(refusal.id, refusal.now)).returning({ id: oauthGrants.id });
  if (dropped[0] === undefined) throw gone();
  return redirectWith(row.redirectUri, { error: 'access_denied', error_description: reason, state: row.state });
}

async function takeGrant(db: Database, codeHash: string): Promise<TakenGrant | undefined> {
  try {
    const rows = await db.delete(beforeRequested).where(eq(beforeRequested.codeHash, codeHash)).returning();
    return rows[0];
  } catch (err) {
    if (!isNotMigrated(err)) throw err;
    const rows = await db.delete(beforeScopes).where(eq(beforeScopes.codeHash, codeHash)).returning();
    return rows[0] === undefined ? undefined : { ...rows[0], scopes: null, membership: null };
  }
}

function holderOf(row: TakenGrant): GrantHolder | null {
  if (row.agent !== null && row.membership === null) return { agent: row.agent };
  return row.agent === null && row.membership !== null ? { membership: row.membership } : null;
}

export async function redeemGrant(db: Database, code: string, now: number): Promise<ApprovedGrant | null> {
  const row = await takeGrant(db, tokenHashOf(code));
  if (row === undefined || row.expiresAt <= now || row.owner === null || row.createdBy === null) return null;
  const holder = holderOf(row);
  if (holder === null) return null;
  return { ...holder, owner: row.owner, createdBy: row.createdBy, clientId: row.clientId, clientName: row.clientName, redirectUri: row.redirectUri, codeChallenge: row.codeChallenge, scopes: grantScopesOf(row.scopes) };
}
