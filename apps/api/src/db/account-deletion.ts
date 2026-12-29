import { and, asc, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import { dropChatSessions } from './agent-sessions.js';
import type { Database } from './client.js';
import { removeOrganization } from './organization-deletion.js';
import { agents, authSessions, chatMembers, chatPins, chatReads, chatRoles, chats, chatViews, mcpApprovals, memberships, memoryReads, organizations, pushDevices, pushOutbox, routineRuns, users } from './schema.js';

export interface AccountRemoval {
  sessions: string[];
  chats: number;
  organizations: string[];
}

interface Seat {
  id: string;
  name: string;
  role: 'admin' | 'member';
}

async function lockedSeats(tx: Database, user: string): Promise<Seat[]> {
  const mine = tx.select({ id: memberships.organization }).from(memberships).where(eq(memberships.userId, user));
  await tx.select({ id: organizations.id }).from(organizations).where(inArray(organizations.id, mine)).orderBy(asc(organizations.id)).for('update');
  return tx
    .select({ id: organizations.id, name: sql<string>`coalesce(${organizations.name}, ${organizations.slug})`, role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organization))
    .where(eq(memberships.userId, user))
    .orderBy(asc(organizations.id));
}

async function emptiedBy(tx: Database, seat: Seat): Promise<boolean> {
  const members = await tx.$count(memberships, eq(memberships.organization, seat.id));
  if (members > 1) {
    const admins = await tx.$count(memberships, and(eq(memberships.organization, seat.id), eq(memberships.role, 'admin')));
    if (seat.role === 'admin' && admins === 1) throw new ApiError(`You are the only admin of ${seat.name}. Make another member an admin first, then delete your account.`, 409);
    return false;
  }
  if ((await tx.$count(agents, eq(agents.owner, seat.id))) > 0) throw new ApiError(`${seat.name} has only you and still has agents. Delete its agents first, then delete your account.`, 409);
  return true;
}

async function removePrivateChats(tx: Database, user: string, now: number): Promise<number> {
  const removed = await tx
    .delete(chats)
    .where(
      and(
        eq(chats.createdBy, user),
        eq(chats.shared, 'private'),
        notExists(tx.select({ one: sql`1` }).from(chatMembers).where(and(eq(chatMembers.chat, chats.id), sql`${chatMembers.userId} <> ${user}`))),
        notExists(tx.select({ one: sql`1` }).from(chatRoles).where(eq(chatRoles.chat, chats.id))),
        notExists(tx.select({ one: sql`1` }).from(routineRuns).where(eq(routineRuns.chat, chats.id))),
      ),
    )
    .returning({ id: chats.id });
  for (const chat of removed) await dropChatSessions(tx, chat.id, now);
  return removed.length;
}

async function removeTraces(tx: Database, user: string): Promise<void> {
  await tx.delete(chatMembers).where(eq(chatMembers.userId, user));
  await tx.delete(chatPins).where(eq(chatPins.userId, user));
  await tx.delete(chatReads).where(eq(chatReads.userId, user));
  await tx.delete(chatViews).where(eq(chatViews.userId, user));
  await tx.delete(memoryReads).where(eq(memoryReads.userId, user));
  await tx.delete(pushOutbox).where(eq(pushOutbox.userId, user));
  await tx.delete(pushDevices).where(eq(pushDevices.userId, user));
  await tx.delete(mcpApprovals).where(eq(mcpApprovals.userId, user));
}

export function removeAccount(db: Database, user: string, now: number): Promise<AccountRemoval | null> {
  return db.transaction(async (tx) => {
    const held = await tx.select({ id: users.id }).from(users).where(eq(users.id, user)).for('update');
    if (held[0] === undefined) return null;
    const emptied: string[] = [];
    for (const seat of await lockedSeats(tx, user)) if (await emptiedBy(tx, seat)) emptied.push(seat.id);
    const sessions = await tx.select({ id: authSessions.id }).from(authSessions).where(and(eq(authSessions.userId, user), isNull(authSessions.revokedAt)));
    const removed = await removePrivateChats(tx, user, now);
    for (const id of emptied) await removeOrganization(tx, id, () => undefined);
    await removeTraces(tx, user);
    await tx.delete(users).where(eq(users.id, user));
    return { sessions: sessions.map((s) => s.id), chats: removed, organizations: emptied };
  });
}
