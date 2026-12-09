import { and, asc, eq, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { pgTable } from 'drizzle-orm/pg-core';
import { newId } from '@metro-labs/core/ids';
import { CHAT_USER_RE } from '@metro-labs/http/chat-ticket';
import { APPROVAL_AUDIENCE_MAX } from '@metro-labs/http/mcp-server-protocol';
import type { Database } from './database.js';
import { pushOutbox, pushOutboxColumns } from './schema.js';

export const PUSH_ATTEMPTS_MAX = 5;
export const PUSH_KEEP_MS = 24 * 60 * 60_000;
export const PUSH_TEXT_MAX = 200;
export const PUSH_URL_MAX = 512;

const everyMember = pgTable('push_outbox', pushOutboxColumns());

export type QueuedPush = typeof pushOutbox.$inferSelect;

export interface PushRequest {
  owner: string;
  agent: string | null;
  user?: string;
  approval: string;
  title: string;
  body: string;
  url: string;
  audience?: readonly string[];
}

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function pushAudience(stored: string | null): string[] | null {
  if (stored === null) return null;
  try {
    const users: unknown = JSON.parse(stored);
    return Array.isArray(users) ? users.filter((user): user is string => typeof user === 'string' && CHAT_USER_RE.test(user)).slice(0, APPROVAL_AUDIENCE_MAX) : [];
  } catch {
    return [];
  }
}

export async function queuePush(db: Database, push: PushRequest, now: number): Promise<boolean> {
  if (push.url.length > PUSH_URL_MAX) throw new Error('the notification link is too long');
  const row = { id: newId(), owner: push.owner, agent: push.agent, approval: push.approval, title: cut(push.title, PUSH_TEXT_MAX), body: cut(push.body, PUSH_TEXT_MAX), url: push.url, createdAt: now, nextAt: now };
  if (push.agent === null && (push.user === undefined || push.audience === undefined)) throw new Error('a notification of a person names that person and who gets it');
  if (push.audience === undefined) {
    const inserted = await db.insert(everyMember).values(row).onConflictDoNothing().returning({ id: everyMember.id });
    return inserted.length > 0;
  }
  if (push.audience.length === 0) return false;
  const audience = JSON.stringify([...new Set(push.audience)].slice(0, APPROVAL_AUDIENCE_MAX));
  const inserted = await db.insert(pushOutbox).values({ ...row, audience, userId: push.user ?? null }).onConflictDoNothing().returning({ id: pushOutbox.id });
  return inserted.length > 0;
}

export async function askedAudiences(db: Database, owner: string, agent: string, approvals: readonly string[]): Promise<Map<string, string[] | null>> {
  if (approvals.length === 0) return new Map();
  const rows = await db
    .select({ approval: pushOutbox.approval, audience: pushOutbox.audience })
    .from(pushOutbox)
    .where(and(eq(pushOutbox.owner, owner), eq(pushOutbox.agent, agent), inArray(pushOutbox.approval, [...approvals])));
  return new Map(rows.map((row) => [row.approval, pushAudience(row.audience)]));
}

export async function claimPushes(db: Database, now: number, limit: number): Promise<QueuedPush[]> {
  const due = and(isNull(pushOutbox.sentAt), lte(pushOutbox.nextAt, now), lt(pushOutbox.attempts, PUSH_ATTEMPTS_MAX));
  const oldest = db.select({ id: pushOutbox.id }).from(pushOutbox).where(due).orderBy(asc(pushOutbox.nextAt)).limit(limit);
  return db
    .update(pushOutbox)
    .set({ sentAt: now, attempts: sql`${pushOutbox.attempts} + 1` })
    .where(and(inArray(pushOutbox.id, oldest), due))
    .returning();
}

export async function releasePush(db: Database, id: string, nextAt: number): Promise<void> {
  await db.update(pushOutbox).set({ sentAt: null, nextAt }).where(eq(pushOutbox.id, id));
}

export async function prunePushes(db: Database, now: number): Promise<number> {
  const removed = await db.delete(pushOutbox).where(lt(pushOutbox.createdAt, now - PUSH_KEEP_MS)).returning({ id: pushOutbox.id });
  return removed.length;
}
