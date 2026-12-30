import { and, asc, eq, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { CHAT_TAGS_PER_KIND_MAX, knownTag, NO_CHAT_TAGS, uniqueTags, withDefaultStatuses, type ChatPriority, type ChatTagKind, type ChatTagOptions, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { newId } from '@metro-labs/core/ids';
import type { Database } from './client.js';
import { chatLabels, chatTags, chats, organizations } from './schema.js';

export class TagLimit extends Error {
  constructor(readonly kind: ChatTagKind) {
    super(`the organization already has ${String(CHAT_TAGS_PER_KIND_MAX)} ${kind} names`);
  }
}

export const chatTagLists: Record<ChatTagKind, keyof ChatTagOptions> = { project: 'projects', status: 'statuses', label: 'labels' };

export async function tagOptions(db: Database, owner: string): Promise<ChatTagOptions> {
  const [rows, held] = await Promise.all([
    db.select({ kind: chatTags.kind, name: chatTags.name }).from(chatTags).where(eq(chatTags.owner, owner)).orderBy(asc(chatTags.createdAt), asc(chatTags.name)),
    db.select({ own: organizations.ownStatuses }).from(organizations).where(eq(organizations.id, owner)).limit(1),
  ]);
  const options: ChatTagOptions = { projects: [], statuses: [], labels: [] };
  for (const row of rows) options[chatTagLists[row.kind]].push(row.name);
  return { ...options, statuses: held[0]?.own === true ? options.statuses.slice(0, CHAT_TAGS_PER_KIND_MAX) : withDefaultStatuses(options.statuses) };
}

export async function tagsOfChats(db: Database, ids: readonly string[]): Promise<Map<string, ChatTags>> {
  const found = new Map<string, ChatTags>();
  if (ids.length === 0) return found;
  const project = alias(chatTags, 'project_tag');
  const status = alias(chatTags, 'status_tag');
  const [singles, labels] = await Promise.all([
    db
      .select({ chat: chats.id, project: project.name, status: status.name, priority: chats.priority })
      .from(chats)
      .leftJoin(project, eq(project.id, chats.project))
      .leftJoin(status, eq(status.id, chats.status))
      .where(and(inArray(chats.id, [...ids]), or(isNotNull(chats.project), isNotNull(chats.status), isNotNull(chats.priority)))),
    db
      .select({ chat: chatLabels.chat, name: chatTags.name })
      .from(chatLabels)
      .innerJoin(chatTags, eq(chatTags.id, chatLabels.tag))
      .where(inArray(chatLabels.chat, [...ids]))
      .orderBy(asc(chatLabels.addedAt), asc(chatTags.name)),
  ]);
  for (const row of singles) found.set(row.chat, { project: row.project, status: row.status, priority: row.priority, labels: [] });
  for (const row of labels) {
    const tags = found.get(row.chat) ?? { ...NO_CHAT_TAGS, labels: [] };
    tags.labels.push(row.name);
    found.set(row.chat, tags);
  }
  return found;
}

export const tagsOfChat = async (db: Database, chat: string): Promise<ChatTags> => (await tagsOfChats(db, [chat])).get(chat) ?? NO_CHAT_TAGS;

export interface TagScope {
  owner: string;
  by: string | null;
  now: number;
}

export async function lockTagNames(tx: Database, owner: string, edits: boolean): Promise<void> {
  const key = sql`hashtextextended(${`metro-chat-tags:${owner}`}, 0)`;
  await tx.execute(edits ? sql`SELECT pg_advisory_xact_lock(${key})` : sql`SELECT pg_advisory_xact_lock_shared(${key})`);
}

export async function tagNamed(db: Database, owner: string, kind: ChatTagKind, name: string): Promise<string | null> {
  const rows = await db.select({ id: chatTags.id }).from(chatTags).where(and(eq(chatTags.owner, owner), eq(chatTags.kind, kind), sql`lower(${chatTags.name}) = lower(${name})`)).limit(1);
  return rows[0]?.id ?? null;
}

export async function tagFor(db: Database, scope: TagScope, kind: ChatTagKind, name: string): Promise<string> {
  const known = await tagNamed(db, scope.owner, kind, name);
  if (known !== null) return known;
  const [counted] = await db.select({ count: sql<number>`count(*)::int` }).from(chatTags).where(and(eq(chatTags.owner, scope.owner), eq(chatTags.kind, kind)));
  if ((counted?.count ?? 0) >= CHAT_TAGS_PER_KIND_MAX) throw new TagLimit(kind);
  await db.insert(chatTags).values({ id: newId(), owner: scope.owner, kind, name, createdBy: scope.by, createdAt: scope.now }).onConflictDoNothing();
  const made = await tagNamed(db, scope.owner, kind, name);
  if (made === null) throw new Error(`the ${kind} could not be kept`);
  return made;
}

export async function projectTag(db: Database, owner: string, name: string, by: string, now: number): Promise<string> {
  await lockTagNames(db, owner, false);
  const known = knownTag((await tagOptions(db, owner)).projects, name);
  return tagFor(db, { owner, by, now }, 'project', known ?? name);
}

const oneFor = (db: Database, scope: TagScope, kind: ChatTagKind, name: string | null): Promise<string | null> => (name === null ? Promise.resolve(null) : tagFor(db, scope, kind, name));

async function setLabels(db: Database, scope: TagScope, chat: string, names: readonly string[]): Promise<void> {
  const ids: string[] = [];
  for (const name of names) ids.push(await tagFor(db, scope, 'label', name));
  await db.delete(chatLabels).where(ids.length === 0 ? eq(chatLabels.chat, chat) : and(eq(chatLabels.chat, chat), notInArray(chatLabels.tag, ids)));
  if (ids.length > 0) await db.insert(chatLabels).values(ids.map((tag, at) => ({ chat, tag, addedAt: scope.now + at }))).onConflictDoNothing();
}

export async function setChatTags(db: Database, chat: { id: string; owner: string }, change: ChatTagsChange, by: string | null, now: number): Promise<{ before: ChatTags; after: ChatTags }> {
  const scope = { owner: chat.owner, by, now };
  return db.transaction(async (tx) => {
    await lockTagNames(tx, chat.owner, false);
    const before = await tagsOfChat(tx, chat.id);
    const names = await tagOptions(tx, chat.owner);
    const named = (kind: ChatTagKind, name: string | null): string | null => (name === null ? null : (knownTag(names[chatTagLists[kind]], name) ?? name));
    const set: { project?: string | null; status?: string | null; priority?: ChatPriority | null } = {};
    if (change.project !== undefined) set.project = await oneFor(tx, scope, 'project', named('project', change.project));
    if (change.status !== undefined) set.status = await oneFor(tx, scope, 'status', named('status', change.status));
    if (change.priority !== undefined) set.priority = change.priority;
    if (Object.keys(set).length > 0) await tx.update(chats).set(set).where(eq(chats.id, chat.id));
    if (change.labels !== undefined) await setLabels(tx, scope, chat.id, uniqueTags(change.labels.map((label) => named('label', label) ?? label)));
    return { before, after: await tagsOfChat(tx, chat.id) };
  });
}
