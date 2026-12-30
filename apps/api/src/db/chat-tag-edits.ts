import { and, asc, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import { DEFAULT_CHAT_STATUSES, knownTag, tagKey, type ChatTagKind, type ChatTagUsage } from '@metro-labs/core/chat-tags';
import { viewWithTag } from '@metro-labs/core/chat-view-tags';
import { newId } from '@metro-labs/core/ids';
import { chatTagLists, tagFor, tagNamed, tagOptions, type TagScope } from './chat-tags.js';
import type { Database } from './client.js';
import { chatLabels, chatTags, chats, chatViews, organizations } from './schema.js';

export class TagTaken extends Error {
  constructor(readonly kind: ChatTagKind, readonly taken: string) {
    super(`A ${kind} named “${taken}” already exists.`);
  }
}

const COUNT = sql<number>`count(*)::int`;

export async function tagUsage(db: Database, owner: string): Promise<ChatTagUsage> {
  const [options, projects, statuses, labels] = await Promise.all([
    tagOptions(db, owner),
    db.select({ name: chatTags.name, chats: COUNT }).from(chats).innerJoin(chatTags, eq(chatTags.id, chats.project)).where(eq(chats.owner, owner)).groupBy(chatTags.id),
    db.select({ name: chatTags.name, chats: COUNT }).from(chats).innerJoin(chatTags, eq(chatTags.id, chats.status)).where(eq(chats.owner, owner)).groupBy(chatTags.id),
    db.select({ name: chatTags.name, chats: COUNT }).from(chatLabels).innerJoin(chatTags, eq(chatTags.id, chatLabels.tag)).where(eq(chatTags.owner, owner)).groupBy(chatTags.id),
  ]);
  const counted = (names: readonly string[], rows: readonly { name: string; chats: number }[]) => {
    const found = new Map(rows.map((row) => [row.name, row.chats]));
    return names.map((name) => ({ name, chats: found.get(name) ?? 0 }));
  };
  return { projects: counted(options.projects, projects), statuses: counted(options.statuses, statuses), labels: counted(options.labels, labels) };
}

const ofKind = (owner: string, kind: ChatTagKind): SQL | undefined => and(eq(chatTags.owner, owner), eq(chatTags.kind, kind));

async function keepDefaultStatuses(db: Database, scope: TagScope): Promise<void> {
  const [held] = await db.select({ own: organizations.ownStatuses }).from(organizations).where(eq(organizations.id, scope.owner)).for('update');
  if (held === undefined || held.own) return;
  for (const [at, name] of DEFAULT_CHAT_STATUSES.entries()) {
    const known = await tagNamed(db, scope.owner, 'status', name);
    if (known === null) await db.insert(chatTags).values({ id: newId(), owner: scope.owner, kind: 'status', name, createdBy: null, createdAt: at });
    else await db.update(chatTags).set({ createdAt: at }).where(eq(chatTags.id, known));
  }
  await db.update(organizations).set({ ownStatuses: true }).where(eq(organizations.id, scope.owner));
}

function editing<T>(db: Database, scope: TagScope, kind: ChatTagKind, edit: (tx: Database) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`metro-chat-tags:${scope.owner}`}, 0))`);
    if (kind === 'status') await keepDefaultStatuses(tx, scope);
    return edit(tx);
  });
}

async function refuseTaken(db: Database, owner: string, kind: ChatTagKind, name: string, except: string | null): Promise<void> {
  const names = (await tagOptions(db, owner))[chatTagLists[kind]].filter((one) => except === null || tagKey(one) !== tagKey(except));
  const taken = knownTag(names, name);
  if (taken !== null) throw new TagTaken(kind, taken);
}

async function changeViews(db: Database, owner: string, kind: ChatTagKind, from: string, to: string | null): Promise<void> {
  const rows = await db
    .select({ userId: chatViews.userId, saved: chatViews.sectionOrder })
    .from(chatViews)
    .where(and(eq(chatViews.owner, owner), isNotNull(chatViews.sectionOrder)))
    .orderBy(asc(chatViews.userId))
    .for('update');
  for (const row of rows) {
    const next = viewWithTag(row.saved, kind, from, to);
    if (next !== null) await db.update(chatViews).set({ sectionOrder: next }).where(and(eq(chatViews.owner, owner), eq(chatViews.userId, row.userId)));
  }
}

export const createTag = (db: Database, scope: TagScope, kind: ChatTagKind, name: string): Promise<void> =>
  editing(db, scope, kind, async (tx) => {
    await refuseTaken(tx, scope.owner, kind, name, null);
    await tagFor(tx, scope, kind, name);
  });

export const renameTag = (db: Database, scope: TagScope, kind: ChatTagKind, from: string, to: string): Promise<boolean> =>
  editing(db, scope, kind, async (tx) => {
    const id = await tagNamed(tx, scope.owner, kind, from);
    if (id === null) return false;
    await refuseTaken(tx, scope.owner, kind, to, from);
    await tx.update(chatTags).set({ name: to }).where(and(ofKind(scope.owner, kind), eq(chatTags.id, id)));
    await changeViews(tx, scope.owner, kind, from, to);
    return true;
  });

export const deleteTag = (db: Database, scope: TagScope, kind: ChatTagKind, name: string): Promise<boolean> =>
  editing(db, scope, kind, async (tx) => {
    const id = await tagNamed(tx, scope.owner, kind, name);
    if (id === null) return false;
    await tx.delete(chatTags).where(and(ofKind(scope.owner, kind), eq(chatTags.id, id)));
    await changeViews(tx, scope.owner, kind, name, null);
    return true;
  });
