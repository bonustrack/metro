import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatMessages, memberships, users } from './schema.js';

const ORGANIZATION_PEOPLE_MAX = 2_000;

export interface Person {
  id: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

export async function chatAuthors(db: Database, chat: string, ids: readonly string[]): Promise<Set<string | null>> {
  if (ids.length === 0) return new Set();
  const rows = await db.selectDistinct({ author: chatMessages.author }).from(chatMessages).where(and(eq(chatMessages.chat, chat), inArray(chatMessages.author, ids)));
  return new Set(rows.map((row) => row.author));
}

export async function peopleOf(db: Database, ids: readonly string[]): Promise<Person[]> {
  if (ids.length === 0) return [];
  return db.select({ id: users.id, name: users.name, email: users.email, picture: sql<string | null>`coalesce(${users.avatar}, ${users.picture})` }).from(users).where(inArray(users.id, [...new Set(ids)])).orderBy(asc(users.id));
}

export async function organizationPeople(db: Database, owner: string): Promise<Person[]> {
  return db
    .select({ id: users.id, name: users.name, email: users.email, picture: sql<string | null>`coalesce(${users.avatar}, ${users.picture})` })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organization, owner))
    .orderBy(asc(users.id))
    .limit(ORGANIZATION_PEOPLE_MAX);
}

export async function adminsAmong(db: Database, owner: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ user: memberships.userId }).from(memberships).where(and(eq(memberships.organization, owner), eq(memberships.role, 'admin'), inArray(memberships.userId, [...ids])));
  return new Set(rows.map((row) => row.user));
}

export async function membersAmong(db: Database, owner: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ user: memberships.userId }).from(memberships).where(and(eq(memberships.organization, owner), inArray(memberships.userId, [...ids])));
  return new Set(rows.map((row) => row.user));
}
