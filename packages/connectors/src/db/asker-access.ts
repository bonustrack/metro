import { and, asc, desc, eq, exists, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { boolean, pgTable, text } from 'drizzle-orm/pg-core';
import { errMsg, log } from '@metro-labs/core/log';
import { APPROVAL_AUDIENCE_MAX } from '@metro-labs/http/mcp-server-protocol';
import type { Database } from './database.js';
import { seatReachesAgent } from './agent-access.js';
import { everyoneReaches, gatewayGranted, grantReaches } from './member-access.js';
import { memberships } from './member-schema.js';
import { itemGrants } from './role-schema.js';

type GrantPolicies = readonly (string | null)[];

export interface AskerAccess {
  connectors: ReadonlyMap<string, readonly GrantPolicies[]>;
  skills: ReadonlySet<string>;
  stores: ReadonlyMap<string, readonly GrantPolicies[]>;
}

export type GrantItem = { connector: string } | { store: string };

interface Seats {
  missing: boolean;
  restricting: (string | null)[];
}

const chatSeats = pgTable('chat_members', { chat: text('chat').notNull(), userId: text('user_id').notNull(), access: text('access').notNull(), guest: boolean('guest').notNull() });
const chatOwners = pgTable('chats', { id: text('id').primaryKey(), owner: text('owner').notNull() });

interface GrantRow {
  connector: string | null;
  skill: string | null;
  store: string | null;
  policy: string | null;
}

const NOTHING: AskerAccess = { connectors: new Map(), skills: new Set(), stores: new Map() };

const ONE = { one: sql`1` };

const GRANT_COLUMNS = { connector: itemGrants.connector, skill: itemGrants.skill, store: itemGrants.store, policy: itemGrants.policy };

async function writingGuests(db: Database, owner: string, users: readonly string[]): Promise<Set<string>> {
  if (users.length === 0) return new Set();
  try {
    const rows = await db
      .selectDistinct({ user: chatSeats.userId })
      .from(chatSeats)
      .innerJoin(chatOwners, eq(chatOwners.id, chatSeats.chat))
      .where(and(eq(chatOwners.owner, owner), eq(chatSeats.guest, true), eq(chatSeats.access, 'write'), inArray(chatSeats.userId, [...users])));
    return new Set(rows.map((row) => row.user));
  } catch (err) {
    log.warn({ owner, err: errMsg(err) }, 'access: the guests who write in chats could not be read, so someone outside the organization gets nothing');
    return new Set();
  }
}

async function seatsOf(db: Database, owner: string, users: readonly string[]): Promise<Seats> {
  const asked = [...new Set(users)];
  const rows = await db.select({ id: memberships.id, user: memberships.userId, role: memberships.role }).from(memberships).where(and(eq(memberships.organization, owner), inArray(memberships.userId, asked)));
  const found = new Set(rows.map((row) => row.user));
  const outside = asked.filter((user) => !found.has(user));
  const guests = await writingGuests(db, owner, outside);
  const restricting: (string | null)[] = rows.filter((row) => row.role !== 'admin').map((row) => row.id);
  return { missing: outside.some((user) => !guests.has(user)), restricting: outside.length > 0 ? [...restricting, null] : restricting };
}

function itemsOf(rows: readonly GrantRow[], pick: (row: GrantRow) => string | null): Map<string, (string | null)[]> {
  const out = new Map<string, (string | null)[]>();
  for (const row of rows) {
    const id = pick(row);
    if (id !== null) out.set(id, [...(out.get(id) ?? []), row.policy]);
  }
  return out;
}

function heldByAll(seats: readonly GrantRow[][], pick: (row: GrantRow) => string | null): Map<string, GrantPolicies[]> {
  const each = seats.map((rows) => itemsOf(rows, pick));
  const [first, ...rest] = each;
  const out = new Map<string, GrantPolicies[]>();
  for (const id of first?.keys() ?? []) if (rest.every((items) => items.has(id))) out.set(id, each.map((items) => items.get(id) ?? []));
  return out;
}

async function memberGrants(db: Database, owner: string, users: readonly string[]): Promise<{ users: Set<string>; seats: Map<string, GrantRow[]> }> {
  const rows = await db
    .select({ seat: memberships.id, user: memberships.userId, role: memberships.role, grant: itemGrants.id, ...GRANT_COLUMNS })
    .from(memberships)
    .leftJoin(itemGrants, and(ne(memberships.role, 'admin'), grantReaches(db, owner, memberships.id)))
    .where(and(eq(memberships.organization, owner), inArray(memberships.userId, [...users])));
  const seats = new Map<string, GrantRow[]>();
  for (const row of rows.filter((one) => one.role !== 'admin')) {
    const held = seats.get(row.seat) ?? [];
    if (row.grant !== null) held.push({ connector: row.connector, skill: row.skill, store: row.store, policy: row.policy });
    seats.set(row.seat, held);
  }
  return { users: new Set(rows.map((row) => row.user)), seats };
}

async function outsideGrants(db: Database, owner: string, outside: readonly string[]): Promise<{ missing: boolean; grants: GrantRow[] }> {
  if (outside.length === 0) return { missing: false, grants: [] };
  const [guests, grants] = await Promise.all([writingGuests(db, owner, outside), db.select(GRANT_COLUMNS).from(itemGrants).where(everyoneReaches(db, owner))]);
  return { missing: outside.some((user) => !guests.has(user)), grants };
}

export async function askerAccess(db: Database, owner: string, users: readonly string[]): Promise<AskerAccess | null> {
  if (users.length === 0) return null;
  const asked = [...new Set(users)];
  const members = await memberGrants(db, owner, asked);
  const outside = asked.filter((user) => !members.users.has(user));
  const everyone = await outsideGrants(db, owner, outside);
  if (everyone.missing) return NOTHING;
  const grants = outside.length > 0 ? [...members.seats.values(), everyone.grants] : [...members.seats.values()];
  if (grants.length === 0) return null;
  return {
    connectors: heldByAll(grants, (row) => row.connector),
    skills: new Set(heldByAll(grants, (row) => row.skill).keys()),
    stores: heldByAll(grants, (row) => row.store),
  };
}

export async function askersMayUseGateway(db: Database, owner: string, users: readonly string[]): Promise<boolean> {
  if (users.length === 0) return true;
  const seats = await seatsOf(db, owner, users);
  if (seats.missing) return false;
  const held = await Promise.all(seats.restricting.map((seat) => gatewayGranted(db, owner, seat)));
  return held.every(Boolean);
}

const itemColumn = (item: GrantItem): SQL => ('connector' in item ? eq(itemGrants.connector, item.connector) : eq(itemGrants.store, item.store));

export async function itemAudience(db: Database, owner: string, agent: string, item: GrantItem): Promise<string[] | null> {
  const granted = exists(db.select(ONE).from(itemGrants).where(and(itemColumn(item), grantReaches(db, owner, memberships.id))));
  const admin = eq(memberships.role, 'admin');
  const allows = or(admin, and(granted, seatReachesAgent(db, owner, agent)));
  const rows = await db
    .select({ user: memberships.userId, allowed: sql<boolean>`(${allows})` })
    .from(memberships)
    .where(eq(memberships.organization, owner))
    .orderBy(desc(sql`(${admin})`), asc(memberships.userId));
  if (rows.every((row) => row.allowed)) return null;
  const allowed = rows.filter((row) => row.allowed).map((row) => row.user);
  if (allowed.length > APPROVAL_AUDIENCE_MAX) log.warn({ owner, people: allowed.length }, 'access: more people may answer this approval than an audience holds, so only the first are named');
  return allowed.slice(0, APPROVAL_AUDIENCE_MAX);
}
