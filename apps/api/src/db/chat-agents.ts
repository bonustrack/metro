import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Database } from './client.js';
import { dropChatSessions } from './agent-sessions.js';
import type { AgentRow } from './chat-runs.js';
import { agents, chatAgents, chatMembers, chatMessages, chats } from './schema.js';

export const CHAT_AGENTS_MAX = 200;

export class OutsideReaders extends Error {}

export async function agentNames(db: Database, owner: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.owner, owner), inArray(agents.id, [...new Set(ids)])));
  return new Map(rows.flatMap(({ id, name }) => (name === null || name.trim() === '' ? [] : [[id, name] as const])));
}

export async function agentRowOf(db: Database, chat: string, agent: string): Promise<AgentRow | null> {
  const [row] = await db.select().from(chatAgents).where(and(eq(chatAgents.chat, chat), eq(chatAgents.agent, agent)));
  return row ?? null;
}

export async function lockChat(tx: Database, chat: string): Promise<void> {
  await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chat)).for('update');
}

const waitsFor = (agent: string): SQL => sql`${chatMessages.asked} -> ${agent}::text = 'null'::jsonb`;

const forget = async (tx: Database, agent: string, within: SQL | undefined): Promise<void> => {
  await tx.update(chatMessages).set({ asked: sql`${chatMessages.asked} - ${agent}::text` }).where(and(within, eq(chatMessages.role, 'user'), waitsFor(agent)));
};

const nameAnother = async (tx: Database, gone: readonly string[], within: SQL | undefined): Promise<void> => {
  const left = sql`"ca"."chat" = "chats"."id" and "ca"."agent" not in (${sql.join(gone.map((agent) => sql`${agent}`), sql`, `)})`;
  const next = (column: SQL): SQL => sql`(select ${column} from "chat_agents" as "ca" where ${left} order by "ca"."added_at", "ca"."agent" limit 1)`;
  await tx
    .update(chats)
    .set({ agent: next(sql`"ca"."agent"`), session: next(sql`"ca"."session"`), sessions: next(sql`"ca"."sessions"`), workersUntil: next(sql`"ca"."workers_until"`) })
    .where(and(within, inArray(chats.agent, [...gone])));
};

async function fillOld(tx: Database, chat: string, only: string): Promise<void> {
  const reply = sql`(select "r"."id" from "chat_messages" as "r" where "r"."chat" = ${chat} and "r"."reply_to" = "chat_messages"."id" limit 1)`;
  await tx.update(chatMessages).set({ asked: sql`jsonb_build_object(${only}::text, coalesce(${chatMessages.answeredBy}, ${reply}))` }).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'user'), sql`${chatMessages.asked} is null`));
  await tx.update(chatMessages).set({ agent: only }).where(and(eq(chatMessages.chat, chat), eq(chatMessages.role, 'assistant'), sql`${chatMessages.agent} is null`));
  const read = sql`coalesce((select max("m"."seq") from "chat_messages" as "m" where "m"."chat" = ${chat} and "m"."role" = 'user'), 0)`;
  await tx.update(chatAgents).set({ cursor: sql`greatest(${chatAgents.cursor}, ${read})` }).where(and(eq(chatAgents.chat, chat), eq(chatAgents.agent, only)));
}

export interface AgentsChange {
  added: string[];
  removed: string[];
}

export async function setAgents(tx: Database, chat: string, wanted: readonly string[], by: string, now: number): Promise<AgentsChange> {
  const held = (await tx.select({ agent: chatAgents.agent }).from(chatAgents).where(eq(chatAgents.chat, chat)).orderBy(asc(chatAgents.addedAt), asc(chatAgents.agent))).map((row) => row.agent);
  const added = wanted.filter((agent) => !held.includes(agent));
  const removed = held.filter((agent) => !wanted.includes(agent));
  const only = held.length === 1 ? held[0] : undefined;
  if (added.length > 0 && only !== undefined) await fillOld(tx, chat, only);
  if (added.length > 0) await tx.insert(chatAgents).values(added.map((agent) => ({ chat, agent, addedBy: by, addedAt: now })));
  if (removed.length > 0) {
    await nameAnother(tx, removed, eq(chats.id, chat));
    for (const agent of removed) await forget(tx, agent, eq(chatMessages.chat, chat));
    await tx.delete(chatAgents).where(and(eq(chatAgents.chat, chat), inArray(chatAgents.agent, removed)));
    await dropChatSessions(tx, chat, now, removed);
  }
  return { added, removed };
}

export async function keepInside(tx: Database, chat: string): Promise<void> {
  const [row] = await tx
    .select({
      open: chats.public,
      guests: sql<boolean>`exists (select 1 from ${chatMembers} where ${chatMembers.chat} = ${chats.id} and ${chatMembers.guest})`,
      agents: sql<number>`(select count(*)::int from ${chatAgents} where ${chatAgents.chat} = ${chats.id})`,
    })
    .from(chats)
    .where(eq(chats.id, chat));
  if (row !== undefined && row.agents > 1 && (row.open || row.guests)) throw new OutsideReaders();
}

export async function dropAgentChats(tx: Database, agent: string): Promise<void> {
  const held = tx.select({ chat: chatAgents.chat }).from(chatAgents).where(eq(chatAgents.agent, agent));
  const others = sql<boolean>`exists (select 1 from "chat_agents" as "ca" where "ca"."chat" = "chats"."id" and "ca"."agent" <> ${agent})`;
  const rows = await tx.select({ id: chats.id, others }).from(chats).where(inArray(chats.id, held)).orderBy(asc(chats.id)).for('update');
  const shared = rows.filter((row) => row.others).map((row) => row.id);
  if (shared.length > 0) {
    await nameAnother(tx, [agent], inArray(chats.id, shared));
    await forget(tx, agent, inArray(chatMessages.chat, shared));
  }
  await tx.delete(chats).where(eq(chats.agent, agent));
  await tx.delete(chatAgents).where(eq(chatAgents.agent, agent));
}
