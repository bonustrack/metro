import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { CHATS_LISTED_MAX } from '@metro-labs/core/chat-tags';
import { usersReachingAgents } from '@metro-labs/connectors/db/agent-access';
import { chatColumns, type ChatRow } from './chats.js';
import type { Database } from './client.js';
import { agents, chatMembers, chatRoles, chats, memberships, roleMembers, roles, users } from './schema.js';

export type ChatAccess = 'read' | 'write';
export const CHAT_GUESTS_MAX = 20;
export const CHAT_ROLES_MAX = 20;

export interface ChatSeat {
  user: string;
  access: ChatAccess;
  guest: boolean;
  addedAt: number;
}

export async function seatsOf(db: Database, ids: readonly string[]): Promise<Map<string, ChatSeat[]>> {
  const out = new Map<string, ChatSeat[]>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ chat: chatMembers.chat, user: chatMembers.userId, access: chatMembers.access, guest: chatMembers.guest, addedAt: chatMembers.addedAt })
    .from(chatMembers)
    .where(inArray(chatMembers.chat, [...ids]))
    .orderBy(asc(chatMembers.addedAt), asc(chatMembers.userId));
  for (const { chat, ...seat } of rows) out.set(chat, [...(out.get(chat) ?? []), seat]);
  return out;
}

export async function isGuestSomewhere(db: Database, user: string): Promise<boolean> {
  const rows = await db.select({ chat: chatMembers.chat }).from(chatMembers).where(and(eq(chatMembers.userId, user), eq(chatMembers.guest, true))).limit(1);
  return rows.length > 0;
}

export async function guestChats(db: Database, user: string): Promise<ChatRow[]> {
  return db
    .select(chatColumns)
    .from(chats)
    .innerJoin(agents, and(eq(agents.id, chats.agent), eq(agents.owner, chats.owner)))
    .innerJoin(chatMembers, and(eq(chatMembers.chat, chats.id), eq(chatMembers.userId, user), eq(chatMembers.guest, true)))
    .orderBy(desc(chats.updatedAt), asc(chats.id))
    .limit(CHATS_LISTED_MAX);
}

export type NewSeat = Pick<ChatSeat, 'user' | 'access'>;

export async function setSeats(db: Database, chat: string, guest: boolean, list: readonly NewSeat[], by: string, now: number): Promise<void> {
  await db.transaction(async (tx) => {
    const held = await tx.select({ user: chatMembers.userId, addedBy: chatMembers.addedBy, addedAt: chatMembers.addedAt }).from(chatMembers).where(and(eq(chatMembers.chat, chat), eq(chatMembers.guest, guest)));
    const before = new Map(held.map((row) => [row.user, row]));
    await tx.delete(chatMembers).where(and(eq(chatMembers.chat, chat), eq(chatMembers.guest, guest)));
    if (list.length === 0) return;
    const rows = list.map(({ user, access }) => ({ chat, userId: user, access, guest, addedBy: before.get(user)?.addedBy ?? by, addedAt: before.get(user)?.addedAt ?? now }));
    await tx.insert(chatMembers).values(rows).onConflictDoUpdate({ target: [chatMembers.chat, chatMembers.userId], set: { access: sql`excluded.access`, guest: sql`excluded.guest` } });
  });
}

export async function emailsOf(db: Database, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, [...new Set(ids)]));
  return new Map(rows.flatMap((row) => (row.email === null ? [] : [[row.id, row.email] as const])));
}

export async function signedInSince(db: Database, seats: readonly Pick<ChatSeat, 'user' | 'addedAt'>[]): Promise<Set<string>> {
  if (seats.length === 0) return new Set();
  const rows = await db.select({ id: users.id, at: users.lastLoginAt }).from(users).where(inArray(users.id, seats.map((seat) => seat.user)));
  const logins = new Map(rows.map((row) => [row.id, row.at === null ? null : Date.parse(row.at)]));
  return new Set(seats.filter((seat) => (logins.get(seat.user) ?? -1) >= seat.addedAt).map((seat) => seat.user));
}

export interface RoleSeat {
  role: string;
  name: string;
  access: ChatAccess;
}

export async function roleSeatsOf(db: Database, ids: readonly string[]): Promise<Map<string, RoleSeat[]>> {
  const out = new Map<string, RoleSeat[]>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ chat: chatRoles.chat, role: chatRoles.role, name: roles.name, access: chatRoles.access })
    .from(chatRoles)
    .innerJoin(roles, eq(roles.id, chatRoles.role))
    .where(inArray(chatRoles.chat, [...ids]))
    .orderBy(asc(chatRoles.addedAt), asc(chatRoles.role));
  for (const { chat, ...seat } of rows) out.set(chat, [...(out.get(chat) ?? []), seat]);
  return out;
}

export async function rolesHeld(db: Database, owner: string, user: string): Promise<Set<string>> {
  const rows = await db
    .select({ role: roleMembers.role })
    .from(roleMembers)
    .innerJoin(memberships, eq(memberships.id, roleMembers.membership))
    .innerJoin(roles, and(eq(roles.id, roleMembers.role), eq(roles.owner, owner)))
    .where(and(eq(memberships.organization, owner), eq(memberships.userId, user)));
  return new Set(rows.map((row) => row.role));
}

export async function roleUsers(db: Database, owner: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ user: memberships.userId })
    .from(roleMembers)
    .innerJoin(memberships, and(eq(memberships.id, roleMembers.membership), eq(memberships.organization, owner)))
    .where(inArray(roleMembers.role, [...ids]));
  return [...new Set(rows.map((row) => row.user))];
}

export async function ownRoles(db: Database, owner: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: roles.id, name: roles.name }).from(roles).where(and(eq(roles.owner, owner), isNull(roles.builtin), inArray(roles.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row.name]));
}

export async function setRoleSeats(db: Database, chat: string, list: readonly Pick<RoleSeat, 'role' | 'access'>[], by: string, now: number): Promise<void> {
  await db.transaction(async (tx) => {
    const held = await tx.select({ role: chatRoles.role, addedBy: chatRoles.addedBy, addedAt: chatRoles.addedAt }).from(chatRoles).where(eq(chatRoles.chat, chat));
    const before = new Map(held.map((row) => [row.role, row]));
    await tx.delete(chatRoles).where(eq(chatRoles.chat, chat));
    if (list.length === 0) return;
    await tx.insert(chatRoles).values(list.map(({ role, access }) => ({ chat, role, access, addedBy: before.get(role)?.addedBy ?? by, addedAt: before.get(role)?.addedAt ?? now })));
  });
}

export interface Reach {
  agent: boolean;
  seats: ChatSeat[];
  roles: RoleSeat[];
  held: ReadonlySet<string>;
}

export async function reachIn(db: Database, { owner, id: chat, agents: all }: Pick<ChatRow, 'owner' | 'id' | 'agents'>, user: string): Promise<Reach> {
  const [allowed, seats, roles] = await Promise.all([usersReachingAgents(db, owner, all, [user]), seatsOf(db, [chat]), roleSeatsOf(db, [chat])]);
  const seated = roles.get(chat) ?? [];
  return { agent: allowed.has(user), seats: seats.get(chat) ?? [], roles: seated, held: seated.length === 0 ? new Set() : await rolesHeld(db, owner, user) };
}
