import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import { CHATS_LISTED_MAX } from '@metro-labs/core/chat-tags';
import { userReachesAgent } from '@metro-labs/connectors/db/agent-access';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import type { Database } from './client.js';
import { markAnswered, readByAnswer, wakeAgents } from './chat-wakes.js';
import { agents, chatAgents, chatMembers, chatMessages, chatPins, chatRoles, chats, memberships, roleMembers, routineRuns, type AskedAgents, type ChatRole } from './schema.js';

const CHAT_MESSAGES_MAX = 500;
const PAGE_BYTES_MAX = 4 * 1024 * 1024;
export const CHATS_PER_PERSON_MAX = 5_000;
export const CHAT_MEMBERS_MAX = 50;
const SEQ_TRIES = 4;
export const WAITING_MAX = CHAT_QUEUE_MAX + 1;

export type ChatShared = 'private' | 'organization';
export interface ChatRow {
  id: string;
  owner: string;
  agent: string;
  agents: string[];
  createdBy: string;
  title: string;
  shared: ChatShared;
  orgAccess: 'read' | 'write';
  public: boolean;
  createdAt: number;
  updatedAt: number;
  workersUntil: number | null;
  budget: number | null;
  stoppedSeq: number;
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
  fromChat?: string | null;
  hops?: number | null;
  agent?: string | null;
  forUser?: string | null;
  asked?: AskedAgents | null;
}

export type NewMessage = Omit<MessageRow, 'seq'>;

export interface Follows {
  after?: number;
  wakes?: boolean;
}

export class ChatStopped extends Error {}

interface ChatAgent {
  id: string;
  host: string | null;
  kind: string;
  name: string | null;
  avatar: string | null;
}

const agentIds = sql<string[]>`(select string_agg("ca"."agent", ',' order by "ca"."added_at", "ca"."agent") from "chat_agents" as "ca" where "ca"."chat" = "chats"."id")`.mapWith((ids: string) => ids.split(','));

const firstAgent = sql<string>`(select "ca"."agent" from "chat_agents" as "ca" where "ca"."chat" = "chats"."id" order by "ca"."added_at", "ca"."agent" limit 1)`;

export const agentsAtHome = sql`(select bool_and("a"."owner" = "chats"."owner") from "chat_agents" as "ca" join "agents" as "a" on "a"."id" = "ca"."agent" where "ca"."chat" = "chats"."id")`;

const busyUntil = sql<number | null>`(select max(greatest("ca"."workers_until", case when "ca"."run" is not null then "ca"."wake_at" end)) from "chat_agents" as "ca" where "ca"."chat" = "chats"."id")`.mapWith(Number);

export const chatColumns = {
  id: chats.id,
  owner: chats.owner,
  agent: firstAgent,
  agents: agentIds,
  createdBy: chats.createdBy,
  title: chats.title,
  shared: chats.shared,
  orgAccess: chats.orgAccess,
  public: chats.public,
  createdAt: chats.createdAt,
  updatedAt: chats.updatedAt,
  workersUntil: busyUntil,
  budget: chats.budget,
  stoppedSeq: chats.stoppedSeq,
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

const reachesAll = (db: Database, owner: string, user: string) =>
  sql`not exists (select 1 from ${chatAgents} where ${chatAgents.chat} = ${chats.id} and not ${userReachesAgent(db, owner, user, chatAgents.agent)})`;

export const openTo = (db: Database, owner: string, user: string) => and(or(eq(chats.createdBy, user), eq(chats.shared, 'organization'), memberOf(user), viaRole(user)), reachesAll(db, owner, user));

export async function chatsOpenTo(db: Database, owner: string, user: string, ids: readonly string[]): Promise<ChatRow[]> {
  if (ids.length === 0) return [];
  return db
    .select(chatColumns)
    .from(chats)
    .where(and(inArray(chats.id, [...ids]), eq(chats.owner, owner), agentsAtHome, openTo(db, owner, user)));
}

export async function visibleChats(db: Database, owner: string, user: string, limit = CHATS_LISTED_MAX): Promise<ChatRow[]> {
  return db
    .select(chatColumns)
    .from(chats)
    .where(and(eq(chats.owner, owner), notARun, agentsAtHome, openTo(db, owner, user)))
    .orderBy(desc(pinnedBy(user)), pinPlace(user), desc(chats.updatedAt), asc(chats.id))
    .limit(limit);
}

export async function chatOf(db: Database, owner: string, id: string): Promise<ChatRow | null> {
  const rows = await db.select(chatColumns).from(chats).where(and(eq(chats.id, id), eq(chats.owner, owner), agentsAtHome)).limit(1);
  return rows[0] ?? null;
}

export async function chatById(db: Database, id: string): Promise<ChatRow | null> {
  const rows = await db.select(chatColumns).from(chats).where(and(eq(chats.id, id), agentsAtHome)).limit(1);
  return rows[0] ?? null;
}

export async function addChatAgents(db: Database, chat: Pick<ChatRow, 'id' | 'agents' | 'createdBy' | 'createdAt'>): Promise<void> {
  await db.insert(chatAgents).values(chat.agents.map((agent) => ({ chat: chat.id, agent, addedBy: chat.createdBy, addedAt: chat.createdAt }))).onConflictDoNothing();
}

export async function insertChat(db: Database, chat: ChatRow, first: MessageRow, members: readonly string[], projectIn: (tx: Database) => Promise<string | null> = () => Promise.resolve(null)): Promise<string | null> {
  return db.transaction(async (tx) => {
    const project = await projectIn(tx);
    await tx.insert(chats).values({ ...chat, project });
    await addChatAgents(tx, chat);
    await tx.insert(chatMessages).values(first);
    if (members.length > 0) await tx.insert(chatMembers).values(members.map((userId) => ({ chat: chat.id, userId, addedBy: chat.createdBy, addedAt: chat.createdAt })));
    return project;
  });
}

export async function updateChat(db: Database, id: string, set: Partial<Pick<ChatRow, 'title' | 'shared' | 'orgAccess' | 'public' | 'budget'>>): Promise<void> {
  if (Object.keys(set).length === 0) return;
  await db.update(chats).set(set).where(eq(chats.id, id));
}

export async function setWorkersUntil(db: Database, id: string, agent: string, until: number | null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(chats).set({ workersUntil: until }).where(and(eq(chats.id, id), eq(chats.agent, agent)));
    await tx.update(chatAgents).set({ workersUntil: until }).where(and(eq(chatAgents.chat, id), eq(chatAgents.agent, agent)));
  });
}

export async function touchChat(db: Database, id: string, at: number): Promise<void> {
  await db.update(chats).set({ updatedAt: at }).where(eq(chats.id, id));
}

export async function deleteChat(db: Database, id: string): Promise<boolean> {
  const removed = await db.delete(chats).where(eq(chats.id, id)).returning({ id: chats.id });
  return removed.length > 0;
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
  agent: chatMessages.agent,
  forUser: chatMessages.forUser,
  asked: chatMessages.asked,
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

export async function messagesOf(db: Database, chat: string, before?: number): Promise<MessageRow[]> {
  const scope = and(eq(chatMessages.chat, chat), before === undefined ? undefined : lt(chatMessages.seq, before));
  const sizes = await db
    .select({ seq: chatMessages.seq, size: sql<number>`length(${chatMessages.body})` })
    .from(chatMessages)
    .where(scope)
    .orderBy(desc(chatMessages.seq))
    .limit(CHAT_MESSAGES_MAX);
  if (sizes.length === 0) return [];
  return db.select(messageColumns).from(chatMessages).where(and(scope, gte(chatMessages.seq, firstSeqWithin(sizes)))).orderBy(asc(chatMessages.seq));
}

export async function chatsStartedBy(db: Database, owner: string, user: string): Promise<number> {
  const rows = await db.select({ count: sql<number>`count(*)::int` }).from(chats).where(and(eq(chats.owner, owner), eq(chats.createdBy, user), notARun));
  return rows[0]?.count ?? 0;
}

export async function messageOf(db: Database, chat: string, id: string): Promise<MessageRow | null> {
  const rows = await db.select(messageColumns).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.id, id))).limit(1);
  return rows[0] ?? null;
}

const writtenBy = (agent: string | null | undefined) => (typeof agent === 'string' ? or(eq(chatMessages.agent, agent), isNull(chatMessages.agent)) : undefined);

export async function replyOf(db: Database, chat: string, message: string, agent?: string): Promise<MessageRow | null> {
  const rows = await db.select(messageColumns).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.replyTo, message), writtenBy(agent))).limit(1);
  return rows[0] ?? null;
}

export async function userMessagesAmong(db: Database, chat: string, ids: readonly string[], agent: string): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: chatMessages.id }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), or(isNull(chatMessages.asked), sql`jsonb_exists(${chatMessages.asked}, ${agent}::text)`), inArray(chatMessages.id, [...ids])));
  return new Set(rows.map((row) => row.id));
}

async function waitingIn(tx: Database, chat: string): Promise<number> {
  const [answered] = await tx.select({ seq: chatMessages.seq }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'assistant'), isNotNull(chatMessages.replyTo))).orderBy(desc(chatMessages.seq)).limit(1);
  const [after] = await tx.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), or(isNull(chatMessages.asked), sql`jsonb_path_exists(${chatMessages.asked}, '$.* ? (@ == null)')`), gt(chatMessages.seq, answered?.seq ?? 0)));
  return after?.count ?? 0;
}

async function postsSince(tx: Database, { chat, agent }: NewMessage, since: number): Promise<number> {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'assistant'), isNull(chatMessages.replyTo), writtenBy(agent), gt(chatMessages.at, since)));
  return row?.count ?? 0;
}

const openSince = (chat: string, after: number | undefined) => and(eq(chats.id, chat), after === undefined ? undefined : lt(chats.stoppedSeq, after));

async function openFor(tx: Database, { chat, at }: NewMessage, after: number | undefined): Promise<void> {
  const rows = await tx.update(chats).set({ updatedAt: at }).where(openSince(chat, after)).returning({ id: chats.id });
  if (rows.length === 0 && after !== undefined) throw new ChatStopped();
}

async function insertLast(tx: Database, row: NewMessage): Promise<number> {
  const [top] = await tx.select({ seq: chatMessages.seq }).from(chatMessages).where(eq(chatMessages.chat, row.chat)).orderBy(desc(chatMessages.seq)).limit(1);
  const seq = (top?.seq ?? 0) + 1;
  await tx.insert(chatMessages).values({ ...row, seq });
  return seq;
}

const heardBy = ({ agent, asked }: NewMessage): string[] => [...(typeof agent === 'string' ? [agent] : []), ...Object.keys(asked ?? {})];

export async function insertPost(tx: Database, row: NewMessage, { after, wakes }: Follows): Promise<number> {
  await openFor(tx, row, after);
  const seq = await insertLast(tx, row);
  if (wakes === true) await wakeAgents(tx, row.chat, heardBy(row), row.at);
  return seq;
}

export async function agentRenamesSince(db: Database, chat: string, since: number): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(chatMessages).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'event'), isNull(chatMessages.author), gt(chatMessages.at, since)));
  return row?.count ?? 0;
}

async function untilFree<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= SEQ_TRIES) throw err;
    }
  }
}

export const appendPost = (db: Database, row: NewMessage, since: number, max: number, follows: Follows = {}): Promise<boolean> =>
  untilFree(() =>
    db.transaction(async (tx) => {
      await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, row.chat)).for('update');
      if ((await postsSince(tx, row, since)) >= max) return false;
      await insertPost(tx, row, follows);
      return true;
    }),
  );

export const appendMessage = (db: Database, row: NewMessage, answers: readonly string[] = [], { after, wakes }: Follows = {}): Promise<number | null> =>
  untilFree(() =>
    db.transaction(async (tx) => {
      if (row.role === 'user' && (await waitingIn(tx, row.chat)) >= WAITING_MAX) return null;
      await openFor(tx, row, after);
      const seq = await insertLast(tx, row);
      await markAnswered(tx, row.chat, row.agent, row.id, answers);
      if (typeof row.agent === 'string') await readByAnswer(tx, row.chat, row.agent, answers, row.at);
      if (wakes === true) await wakeAgents(tx, row.chat, heardBy(row), row.at);
      return seq;
    }),
  );

export async function replaceReply(db: Database, { chat, id, body, agent }: Pick<NewMessage, 'chat' | 'id' | 'body' | 'agent'>, answers: readonly string[] = [], { after }: Follows = {}): Promise<void> {
  await db.transaction(async (tx) => {
    const open = await tx.select({ id: chats.id }).from(chats).where(openSince(chat, after)).for('update');
    if (open.length === 0 && after !== undefined) throw new ChatStopped();
    await tx.update(chatMessages).set({ body }).where(and(eq(chatMessages.chat, chat), eq(chatMessages.id, id)));
    await markAnswered(tx, chat, agent, id, answers);
  });
}
