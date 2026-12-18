import { and, desc, eq, isNull } from 'drizzle-orm';
import { newId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { newAgentToken, tokenHashOf, tokenScopesOf, type TokenScope } from './agent-tokens.js';
import type { Database } from './database.js';
import { memberships } from './member-schema.js';
import { memberTokens } from './schema.js';

export const MEMBER_TOKENS_MAX = 10;

export type MemberTokenRow = typeof memberTokens.$inferSelect;

export interface MemberIdentity {
  member: true;
  owner: string;
  membership: string;
  user: string;
  tokenId: string;
  scopes: TokenScope[];
  admin: boolean;
}

export interface NewMemberToken {
  owner: string;
  membership: string;
  label: string;
  now: number;
  scopes: readonly TokenScope[];
}

export const isMemberIdentity = (identity: { owner: string }): identity is MemberIdentity => 'membership' in identity && 'member' in identity;

const noMember = (): ApiError => new ApiError('no such member', 404);

const tooMany = (): ApiError => new ApiError(`You already have ${String(MEMBER_TOKENS_MAX)} keys. Revoke one first.`, 409);

async function liveCount(tx: Database, owner: string, membership: string): Promise<number> {
  return tx.$count(memberTokens, and(eq(memberTokens.owner, owner), eq(memberTokens.membership, membership), isNull(memberTokens.revokedAt)));
}

export async function checkMemberRoom(tx: Database, owner: string, membership: string): Promise<void> {
  const held = await tx.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.id, membership), eq(memberships.organization, owner))).for('update');
  if (held[0] === undefined) throw noMember();
  if ((await liveCount(tx, owner, membership)) >= MEMBER_TOKENS_MAX) throw tooMany();
}

async function createIn(tx: Database, input: NewMemberToken): Promise<{ row: MemberTokenRow; token: string }> {
  await checkMemberRoom(tx, input.owner, input.membership);
  const token = newAgentToken();
  const row: MemberTokenRow = { id: newId(), owner: input.owner, membership: input.membership, label: input.label, tokenHash: tokenHashOf(token), scopes: tokenScopesOf(input.scopes), createdAt: input.now, lastUsedAt: null, revokedAt: null };
  await tx.insert(memberTokens).values(row);
  return { row, token };
}

export function createMemberToken(db: Database, input: NewMemberToken): Promise<{ row: MemberTokenRow; token: string }> {
  return db.transaction((tx) => createIn(tx, input));
}

export async function listMemberTokens(db: Database, owner: string, membership: string): Promise<MemberTokenRow[]> {
  return db.select().from(memberTokens).where(and(eq(memberTokens.owner, owner), eq(memberTokens.membership, membership))).orderBy(desc(memberTokens.createdAt), desc(memberTokens.id));
}

export async function revokeMemberToken(db: Database, owner: string, membership: string, id: string, now: number): Promise<MemberTokenRow> {
  const mine = and(eq(memberTokens.id, id), eq(memberTokens.owner, owner), eq(memberTokens.membership, membership));
  const revoked = await db.update(memberTokens).set({ revokedAt: now }).where(and(mine, isNull(memberTokens.revokedAt))).returning();
  if (revoked[0] !== undefined) return revoked[0];
  const held = await db.select().from(memberTokens).where(mine).limit(1);
  if (held[0] === undefined) throw new ApiError('no such key', 404);
  return held[0];
}

export const liveMemberToken = (db: Database, tokenHash: string) =>
  db
    .select({ owner: memberTokens.owner, membership: memberTokens.membership, tokenId: memberTokens.id, scopes: memberTokens.scopes, user: memberships.userId, role: memberships.role })
    .from(memberTokens)
    .innerJoin(memberships, and(eq(memberships.id, memberTokens.membership), eq(memberships.organization, memberTokens.owner)))
    .where(and(eq(memberTokens.tokenHash, tokenHash), isNull(memberTokens.revokedAt)))
    .limit(1);

export interface MemberTokenFields {
  owner: string;
  membership: string;
  tokenId: string;
  scopes: string[];
  user: string;
  role: string;
}

export const memberIdentityOf = (row: MemberTokenFields): MemberIdentity => ({ member: true, owner: row.owner, membership: row.membership, user: row.user, tokenId: row.tokenId, scopes: tokenScopesOf(row.scopes), admin: row.role === 'admin' });

export async function findMemberToken(db: Database, tokenHash: string): Promise<MemberIdentity | null> {
  const row = (await liveMemberToken(db, tokenHash))[0];
  return row === undefined ? null : memberIdentityOf(row);
}

export async function touchMemberToken(db: Database, id: string, now: number): Promise<void> {
  await db.update(memberTokens).set({ lastUsedAt: now }).where(eq(memberTokens.id, id));
}

export async function membershipOf(db: Database, owner: string, user: string): Promise<{ id: string; admin: boolean } | null> {
  const rows = await db.select({ id: memberships.id, role: memberships.role }).from(memberships).where(and(eq(memberships.organization, owner), eq(memberships.userId, user))).limit(1);
  const row = rows[0];
  return row === undefined ? null : { id: row.id, admin: row.role === 'admin' };
}
