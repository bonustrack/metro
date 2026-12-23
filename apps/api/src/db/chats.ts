import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import type { Database } from './client.js';
import { agents, chatMembers, chatMessages, chatPins, chatReads, chatRoles, chats, memberships, roleMembers, routineRuns, users, type ChatRole } from './schema.js';

export const CHATS_LISTED_MAX = 200;
const CHAT_MESSAGES_MAX = 500;
const PAGE_BYTES_MAX = 4 * 1024 * 1024;
export const CHATS_PER_PERSON_MAX = 5_000;
export const CHAT_MEMBERS_MAX = 50;
const ORGANIZATION_PEOPLE_MAX = 2_000;
const SEQ_TRIES = 4;
export const WAITING_MAX = CHAT_QUEUE_MAX + 1;

export type ChatShared = 'private' | 'organization';
export interface ChatRow {
  id: string;
  owner: string;
  agent: string;
  createdBy: string;
  title: string;
  shared: ChatShared;
  orgAccess: 'read' | 'write';
  public: boolean;
  createdAt: number;
  updatedAt: number;
  workersUntil: number | null;
}

export interface MessageRow {
  id: string;
  chat: string;
  seq: number;
  role: ChatRole;
  author: string | null;
  replyTo: string | null;
  answeredBy: string | null;
  body: string;
  at: number;
}

export interface Person {
  id: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

interface ChatAgent {
  id: string;
  host: string | null;
  kind: string;
  name: string | null;
  avatar: string | null;
}

export const chatColumns = {
  id: chats.id,
  owner: chats.owner,
  agent: chats.agent,
  createdBy: chats.createdBy,
  title: chats.title,
  shared: chats.shared,
  orgAccess: chats.orgAccess,
  public: chats.public,
  createdAt: chats.createdAt,
  updatedAt: chats.updatedAt,
  workersUntil: chats.workersUntil,
};

export async function chatAgentOf(db: Database, owner: string, agent: string): Promise<ChatAgent | null> {
  const rows = await db.select({ id: agents.id, host: agents.host, kind: agents.kind, name: agents.name, avatar: agents.avatar }).from(agents).where(and(eq(agents.id, agent), eq(agents.owner, owner))).limit(1);
  return rows[0] ?? null;
}

const memberOf = (user: string) =>
  sql`exists (select 1 from ${chatMembers} where ${chatMembers.chat} = ${chats.id} and ${chatMembers.userId} = ${user})`;

const viaRole = (user: string) =>
  sql`exists (select 1 from ${chatRoles} join ${roleMembers} on ${roleMembers.role} = ${chatRoles.role} join ${memberships} on ${memberships.id} = ${roleMembers.membership} where ${chatRoles.chat} = ${chats.id} and ${memberships.userId} = ${user} and ${memberships.organization} = ${chats.owner})`;

const pinnedBy = (user: string) =>
  sql<boolean>`exists (select 1 from ${chatPins} where ${chatPins.chat} = ${chats.id} and ${chatPins.userId} = ${user})`;

const pinPlace = (user: string) =>
  sql`(select ${chatPins.position} from ${chatPins} where ${chatPins.chat} = ${chats.id} and ${chatPins.userId} = ${user}) asc nulls last`;

const notARun = sql`not exists (select 1 from ${routineRuns} where ${routineRuns.chat} = ${chats.id})`;

export async function visibleChats(db: Database, owner: string, user: string): Promise<ChatRow[]> {
  return db
    .select(chatColumns)
    .from(chats)
    .innerJoin(agents, and(eq(agents.id, chats.agent), eq(agents.owner, chats.owner)))
    .where(and(eq(chats.owner, owner), notARun, or(eq(chats.createdBy, user), eq(chats.shared, 'organization'), memberOf(user), viaRole(user))))
    .orderBy(desc(pinnedBy(user)), pinPlace(user), desc(chats.updatedAt), asc(chats.id))
    .limit(CHATS_LISTED_MAX);
}

export async function chatOf(db: Database, owner: string, id: string): Promise<ChatRow | null> {
  const rows = await db
    .select(chatColumns)
    .from(chats)
    .innerJoin(agents, and(eq(agents.id, chats.agent), eq(agents.owner, chats.owner)))
    .where(and(eq(chats.id, id), eq(chats.owner, owner)))
    .limit(1);
  return rows[0] ?? null;
}

export async function chatById(db: Database, id: string): Promise<ChatRow | null> {
  const rows = await db
    .select(chatColumns)
    .from(chats)
    .innerJoin(agents, and(eq(agents.id, chats.agent), eq(agents.owner, chats.owner)))
    .where(eq(chats.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function pinsOf(db: Database, user: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ chat: chatPins.chat }).from(chatPins).where(and(eq(chatPins.userId, user), inArray(chatPins.chat, [...ids])));
  return new Set(rows.map((row) => row.chat));
}

export async function setPinned(db: Database, user: string, chat: string, pinned: boolean, now: number): Promise<void> {
  if (!pinned) {
    await db.delete(chatPins).where(and(eq(chatPins.userId, user), eq(chatPins.chat, chat)));
    return;
  }
  const [top] = await db.select({ first: sql<number | null>`min(${chatPins.position})` }).from(chatPins).where(eq(chatPins.userId, user));
  await db.insert(chatPins).values({ userId: user, chat, pinnedAt: now, position: (top?.first ?? 0) - 1 }).onConflictDoNothing();
}

export async function orderPins(db: Database, user: string, order: readonly string[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const [position, chat] of order.entries()) await tx.update(chatPins).set({ position }).where(and(eq(chatPins.userId, user), eq(chatPins.chat, chat)));
  });
}

export async function insertChat(db: Database, chat: ChatRow, first: MessageRow, members: readonly string[], project: string | null = null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(chats).values({ ...chat, project });
    await tx.insert(chatMessages).values(first);
    if (members.length > 0) await tx.insert(chatMembers).values(members.map((userId) => ({ chat: chat.id, userId, addedBy: chat.createdBy, addedAt: chat.createdAt })));
  });
}

export async function updateChat(db: Database, id: string, set: Partial<Pick<ChatRow, 'title' | 'shared' | 'orgAccess' | 'public'>>): Promise<void> {
  if (Object.keys(set).length === 0) return;
  await db.update(chats).set(set).where(eq(chats.id, id));
}

export async function setWorkersUntil(db: Database, id: string, until: number | null): Promise<void> {
  await db.update(chats).set({ workersUntil: until }).where(eq(chats.id, id));
}

export async function touchChat(db: Database, id: string, at: number): Promise<void> {
  await db.update(chats).set({ updatedAt: at }).where(eq(chats.id, id));
}

export async function deleteChat(db: Database, id: string): Promise<boolean> {
  const removed = await db.delete(chats).where(eq(chats.id, id)).returning({ id: chats.id });
  return removed.length > 0;
}

export async function dropAgentChats(db: Database, agent: string): Promise<void> {
  await db.delete(chats).where(eq(chats.agent, agent));
}

export const messageColumns = {
  id: chatMessages.id,
  chat: chatMessages.chat,
  seq: chatMessages.seq,
  role: chatMessages.role,
  author: chatMessages.author,
  replyTo: chatMessages.replyTo,
  answeredBy: chatMessages.answeredBy,
  body: chatMessages.body,
  at: chatMessages.at,
};

function firstSeqWithin(sizes: readonly { seq: number; size: number }[]): number {
  let total = 0;
  let first = sizes[0]?.seq ?? 0;
  for (const row of sizes) {
    total += row.size;
    if (total > PAGE_BYTES_MAX) break;
    first = row.seq;
  }
  return first;
}

export async function messagesOf(db: Database, chat: string): Promise<MessageRow[]> {
  const sizes = await db
    .select({ seq: chatMessages.seq, size: sql<number>`length(${chatMessages.body})` })
    .from(chatMessages)
    .where(eq(chatMessages.chat, chat))
    .orderBy(desc(chatMessages.seq))
    .limit(CHAT_MESSAGES_MAX);
  if (sizes.length === 0) return [];
  return db.select(messageColumns).from(chatMessages).where(and(eq(chatMessages.chat, chat), gte(chatMessages.seq, firstSeqWithin(sizes)))).orderBy(asc(chatMessages.seq));
}

export async function chatsStartedBy(db: Database, owner: string, user: string): Promise<number> {
  const rows = await db.select({ count: sql<number>`count(*)::int` }).from(chats).where(and(eq(chats.owner, owner), eq(chats.createdBy, user), notARun));
  return rows[0]?.count ?? 0;
}

export async function messageOf(db: Database, chat: string, id: string): Promise<MessageRow | null> {
  const rows = await db.select(messageColumns).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.id, id))).limit(1);
  return rows[0] ?? null;
}

export async function replyOf(db: Database, chat: string, message: string): Promise<MessageRow | null> {
  const rows = await db.select(messageColumns).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.replyTo, message))).limit(1);
  return rows[0] ?? null;
}

export async function asidesBefore(db: Database, chat: string, seq: number, max: number): Promise<MessageRow[]> {
  const asked = sql`coalesce((select max("m"."seq") from "chat_messages" as "m" where "m"."chat" = ${chat} and "m"."role" = 'user' and "m"."seq" < ${seq}), 0)`;
  return db.select(messageColumns).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'aside'), lt(chatMessages.seq, seq), gt(chatMessages.seq, asked))).orderBy(desc(chatMessages.seq)).limit(max);
}

export async function userMessagesAmong(db: Database, chat: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: chatMessages.id }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), inArray(chatMessages.id, [...ids])));
  return new Set(rows.map((row) => row.id));
}

async function waitingIn(tx: Database, chat: string): Promise<number> {
  const [answered] = await tx.select({ seq: chatMessages.seq }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'assistant'), isNotNull(chatMessages.replyTo))).orderBy(desc(chatMessages.seq)).limit(1);
  const [after] = await tx.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), gt(chatMessages.seq, answered?.seq ?? 0)));
  return after?.count ?? 0;
}

async function postsSince(tx: Database, chat: string, since: number): Promise<number> {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'assistant'), isNull(chatMessages.replyTo), gt(chatMessages.at, since)));
  return row?.count ?? 0;
}

async function insertPost(db: Database, row: Omit<MessageRow, 'seq'>, since: number, max: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, row.chat)).for('update');
    if ((await postsSince(tx, row.chat, since)) >= max) return false;
    const [top] = await tx.select({ seq: chatMessages.seq }).from(chatMessages).where(eq(chatMessages.chat, row.chat)).orderBy(desc(chatMessages.seq)).limit(1);
    await tx.insert(chatMessages).values({ ...row, seq: (top?.seq ?? 0) + 1 });
    await tx.update(chats).set({ updatedAt: row.at }).where(eq(chats.id, row.chat));
    return true;
  });
}

export async function agentRenamesSince(db: Database, chat: string, since: number): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'event'), isNull(chatMessages.author), gt(chatMessages.at, since)));
  return row?.count ?? 0;
}

export async function appendPost(db: Database, row: Omit<MessageRow, 'seq'>, since: number, max: number): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await insertPost(db, row, since, max);
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= SEQ_TRIES) throw err;
    }
  }
}

async function markAnswered(tx: Database, chat: string, reply: string, answers: readonly string[]): Promise<void> {
  if (answers.length === 0) return;
  await tx
    .update(chatMessages)
    .set({ answeredBy: reply })
    .where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), inArray(chatMessages.id, [...answers]), isNull(chatMessages.answeredBy)));
}

async function insertNext(db: Database, row: Omit<MessageRow, 'seq'>, answers: readonly string[]): Promise<number | null> {
  return db.transaction(async (tx) => {
    if (row.role === 'user' && (await waitingIn(tx, row.chat)) >= WAITING_MAX) return null;
    const [top] = await tx.select({ seq: chatMessages.seq }).from(chatMessages).where(eq(chatMessages.chat, row.chat)).orderBy(desc(chatMessages.seq)).limit(1);
    const seq = (top?.seq ?? 0) + 1;
    await tx.insert(chatMessages).values({ ...row, seq });
    await markAnswered(tx, row.chat, row.id, answers);
    await tx.update(chats).set({ updatedAt: row.at }).where(eq(chats.id, row.chat));
    return seq;
  });
}

export async function appendMessage(db: Database, row: Omit<MessageRow, 'seq'>, answers: readonly string[] = []): Promise<number | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await insertNext(db, row, answers);
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= SEQ_TRIES) throw err;
    }
  }
}

export async function replaceReply(db: Database, chat: string, id: string, body: string, answers: readonly string[] = []): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(chatMessages).set({ body }).where(and(eq(chatMessages.chat, chat), eq(chatMessages.id, id)));
    await markAnswered(tx, chat, id, answers);
  });
}

export interface LastMessage {
  role: ChatRole;
  seq: number;
  at: number;
  waiting: number | null;
}

const answeredSql = sql<boolean>`("chat_messages"."answered_by" is not null or exists (select 1 from "chat_messages" as "r" where "r"."chat" = "chat_messages"."chat" and "r"."reply_to" = "chat_messages"."id"))`;

export async function lastMessagesOf(db: Database, ids: readonly string[]): Promise<Map<string, LastMessage>> {
  if (ids.length === 0) return new Map();
  const latest = db
    .select({ role: chatMessages.role, seq: chatMessages.seq, at: chatMessages.at })
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chats.id), ne(chatMessages.role, 'event')))
    .orderBy(desc(chatMessages.seq))
    .limit(1)
    .as('latest');
  const asked = db
    .select({ at: chatMessages.at, answered: answeredSql.as('answered') })
    .from(chatMessages)
    .where(and(eq(chatMessages.chat, chats.id), eq(chatMessages.role, 'user')))
    .orderBy(desc(chatMessages.seq))
    .limit(1)
    .as('asked');
  const rows = await db
    .select({ chat: chats.id, role: latest.role, seq: latest.seq, at: latest.at, askedAt: asked.at, answered: asked.answered })
    .from(chats)
    .crossJoinLateral(latest)
    .leftJoinLateral(asked, sql`true`)
    .where(inArray(chats.id, [...ids]));
  return new Map(rows.map((row) => [row.chat, { role: row.role, seq: row.seq, at: row.at, waiting: row.answered || row.askedAt === null ? null : row.askedAt }]));
}

export interface Seen {
  seq: number;
  unread: boolean;
}

export async function seenOf(db: Database, user: string, ids: readonly string[]): Promise<Map<string, Seen>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ chat: chatReads.chat, seq: chatReads.seenSeq, unread: chatReads.unread }).from(chatReads).where(and(eq(chatReads.userId, user), inArray(chatReads.chat, [...ids])));
  return new Map(rows.map((row) => [row.chat, { seq: row.seq, unread: row.unread }]));
}

export async function markSeen(db: Database, chat: string, user: string, seq: number): Promise<void> {
  const set = { seenSeq: sql`greatest(${chatReads.seenSeq}, ${seq})`, unread: false };
  await db.insert(chatReads).values({ chat, userId: user, seenSeq: seq }).onConflictDoUpdate({ target: [chatReads.chat, chatReads.userId], set, setWhere: sql`${chatReads.seenSeq} < ${seq} OR ${chatReads.unread}` });
}

export async function markUnread(db: Database, chat: string, user: string): Promise<void> {
  await db.insert(chatReads).values({ chat, userId: user, seenSeq: 0, unread: true }).onConflictDoUpdate({ target: [chatReads.chat, chatReads.userId], set: { unread: true } });
}

export interface ChatPlace {
  message: string;
  part: number;
}

export async function placeOf(db: Database, chat: string, user: string): Promise<ChatPlace | null> {
  const [row] = await db.select({ message: chatReads.place, part: chatReads.placePart }).from(chatReads).where(and(eq(chatReads.chat, chat), eq(chatReads.userId, user)));
  return row === undefined || row.message === null ? null : { message: row.message, part: row.part };
}

export async function setPlace(db: Database, chat: string, user: string, place: ChatPlace | null): Promise<void> {
  const set = { place: place?.message ?? null, placePart: place?.part ?? 0 };
  await db.insert(chatReads).values({ chat, userId: user, seenSeq: 0, ...set }).onConflictDoUpdate({ target: [chatReads.chat, chatReads.userId], set });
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
