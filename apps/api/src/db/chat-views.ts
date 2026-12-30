import { and, eq, sql } from 'drizzle-orm';
import { FAVORITE_MODELS_MAX, favoriteModelsOf, inFavoriteOrder, sameChatModel, type ChatModel } from '@metro-labs/core/chat';
import { agentOrderOf, chatSortOf, DEFAULT_CHAT_SORT, savedChatBoard, savedChatFields, savedChatFilters, savedSectionOrders, type ChatBoardView, type ChatFilter, type ChatGroupBy, type ChatListField, type ChatListView, type ChatSectionOrders, type ChatSort } from '@metro-labs/core/chat-tags';
import type { Database } from './client.js';
import { chatViews } from './schema.js';

function parsed(raw: string | null | undefined): unknown {
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const personOf = (owner: string, userId: string) => and(eq(chatViews.owner, owner), eq(chatViews.userId, userId));

export async function chatViewOf(db: Database, owner: string, userId: string): Promise<ChatListView> {
  const rows = await db
    .select({ groupBy: chatViews.groupBy, by: chatViews.sortBy, direction: chatViews.sortDir, agents: chatViews.agentOrder, sections: chatViews.sectionOrder })
    .from(chatViews)
    .where(personOf(owner, userId))
    .limit(1);
  const row = rows[0];
  const saved = parsed(row?.sections);
  return { groupBy: row?.groupBy ?? null, sort: chatSortOf(row) ?? DEFAULT_CHAT_SORT, agents: agentOrderOf(parsed(row?.agents)) ?? [], sections: savedSectionOrders(saved), ...savedChatFilters(saved), ...savedChatFields(saved), ...savedChatBoard(saved) };
}

export interface ChatViewChange {
  groupBy: ChatGroupBy;
  sort: ChatSort | null;
  agents: string[] | null;
  sections: Partial<ChatSectionOrders> | null;
  filters: ChatFilter[] | null;
  fields: ChatListField[] | null;
  board: ChatBoardView | null;
}

async function sectionSettings(db: Database, owner: string, userId: string, view: ChatViewChange): Promise<{ sectionOrder?: string }> {
  if (view.sections === null && view.filters === null && view.fields === null && view.board === null) return {};
  const rows = await db.select({ sections: chatViews.sectionOrder }).from(chatViews).where(personOf(owner, userId)).limit(1);
  const saved = parsed(rows[0]?.sections);
  const filters = view.filters ?? savedChatFilters(saved).filters;
  const fields = view.fields ?? savedChatFields(saved).fields;
  const board = view.board ?? savedChatBoard(saved).board;
  return { sectionOrder: JSON.stringify({ ...savedSectionOrders(saved), ...view.sections, filters, fields, board }) };
}

async function lockPerson(db: Database, owner: string, userId: string): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`metro-chat-view:${owner}:${userId}`}, 0))`);
}

export async function setChatView(db: Database, owner: string, userId: string, view: ChatViewChange, now: number): Promise<void> {
  const sort = view.sort === null ? {} : { sortBy: view.sort.by, sortDir: view.sort.direction };
  const agents = view.agents === null ? {} : { agentOrder: JSON.stringify(view.agents) };
  await db.transaction(async (tx) => {
    await lockPerson(tx, owner, userId);
    const sections = await sectionSettings(tx, owner, userId, view);
    const set = { groupBy: view.groupBy, updatedAt: now, ...sort, ...agents, ...sections };
    await tx.insert(chatViews).values({ owner, userId, ...set }).onConflictDoUpdate({ target: [chatViews.owner, chatViews.userId], set });
  });
}

export async function favoriteModelsOfPerson(db: Database, owner: string, userId: string): Promise<ChatModel[]> {
  const rows = await db.select({ favorites: chatViews.modelFavorites }).from(chatViews).where(personOf(owner, userId)).limit(1);
  return favoriteModelsOf(parsed(rows[0]?.favorites));
}

export interface FavoriteChange {
  model: ChatModel;
  favorite: boolean;
}

async function changeFavorites(db: Database, owner: string, userId: string, now: number, change: (before: ChatModel[]) => ChatModel[] | null): Promise<ChatModel[] | null> {
  return db.transaction(async (tx) => {
    await lockPerson(tx, owner, userId);
    const after = change(await favoriteModelsOfPerson(tx, owner, userId));
    if (after === null) return null;
    const set = { modelFavorites: JSON.stringify(after), updatedAt: now };
    await tx.insert(chatViews).values({ owner, userId, ...set }).onConflictDoUpdate({ target: [chatViews.owner, chatViews.userId], set });
    return after;
  });
}

export const setFavoriteModel = (db: Database, owner: string, userId: string, change: FavoriteChange, now: number): Promise<ChatModel[] | null> =>
  changeFavorites(db, owner, userId, now, (before) => {
    const known = before.some((model) => sameChatModel(model, change.model));
    const after = !change.favorite ? before.filter((model) => !sameChatModel(model, change.model)) : known ? before : [...before, change.model];
    return after.length > FAVORITE_MODELS_MAX ? null : after;
  });

export const orderFavoriteModels = (db: Database, owner: string, userId: string, order: readonly ChatModel[], now: number): Promise<ChatModel[] | null> =>
  changeFavorites(db, owner, userId, now, (before) => inFavoriteOrder(before, order));
