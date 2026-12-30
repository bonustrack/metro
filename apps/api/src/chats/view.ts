import { agentOrderOf, chatBoardOf, chatFieldsOf, chatFiltersOf, chatSortOf, isChatGroupBy, sectionOrdersOf, type ChatListView } from '@metro-labs/core/chat-tags';
import { chatModelOf, FAVORITE_MODELS_MAX, favoriteModelsOf, type ChatModel } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { chatViewOf, favoriteModelsOfPerson, orderFavoriteModels, setChatView, setFavoriteModel } from '../db/chat-views.js';
import type { Caller, ChatsDeps } from './read.js';

const INVALID = 'groupBy is project, status, priority, label or null';
const INVALID_SORT = 'sort is {by: status, created, updated or priority, direction: asc or desc}';
const INVALID_AGENTS = 'agents is a list of up to 200 agent ids, each once';
const INVALID_FAVORITE = 'the body is {connection, model, favorite: true or false}';
const INVALID_ORDER = `order is a list of up to ${String(FAVORITE_MODELS_MAX)} models {connection, model}, each once, in their new order`;
const TOO_MANY_FAVORITES = `A person keeps ${String(FAVORITE_MODELS_MAX)} favorite models at most. Remove one first.`;
const INVALID_SECTIONS = 'sections is {project?, label?, status?, priority?}, each a list of up to 201 section keys (text of up to 96 characters, or null), each once';

export const readChatView = async (deps: ChatsDeps, caller: Caller): Promise<{ view: ChatListView }> => ({ view: await chatViewOf(deps.db(), caller.owner, caller.session.userId) });

function optional<T>(raw: unknown, parse: (value: unknown) => T | null, refusal: string): T | null {
  if (raw === undefined) return null;
  const value = parse(raw);
  if (value === null) throw new ApiError(refusal, 400);
  return value;
}

export async function saveChatView(deps: ChatsDeps, caller: Caller, body: unknown): Promise<{ view: ChatListView }> {
  if (!isRecord(body) || !isChatGroupBy(body.groupBy)) throw new ApiError(INVALID, 400);
  const sort = optional(body.sort, chatSortOf, INVALID_SORT);
  const agents = optional(body.agents, agentOrderOf, INVALID_AGENTS);
  const sections = optional(body.sections, sectionOrdersOf, INVALID_SECTIONS);
  const filters = optional(body.filters, chatFiltersOf, 'filters must be a list of up to 200 distinct chat filters');
  const fields = optional(body.fields, chatFieldsOf, 'fields must be a list of distinct chat list field names');
  const board = optional(body.board, chatBoardOf, 'board is {on, columnBy: project, status, priority or label, sort, filters?, fields?}');
  await setChatView(deps.db(), caller.owner, caller.session.userId, { groupBy: body.groupBy, sort, agents, sections, filters, fields, board }, deps.now());
  deps.live?.person(caller.owner, caller.session.userId);
  return readChatView(deps, caller);
}

export const readFavoriteModels = async (deps: ChatsDeps, caller: Caller): Promise<{ favorites: ChatModel[] }> => ({ favorites: await favoriteModelsOfPerson(deps.db(), caller.owner, caller.session.userId) });

function favoriteOrderOf(raw: unknown): ChatModel[] {
  const order = Array.isArray(raw) ? favoriteModelsOf(raw) : [];
  if (!Array.isArray(raw) || order.length !== raw.length) throw new ApiError(INVALID_ORDER, 400);
  return order;
}

function changedFavorites(deps: ChatsDeps, caller: Caller, body: unknown): Promise<ChatModel[] | null> {
  const { owner, session } = caller;
  if (isRecord(body) && body.order !== undefined) return orderFavoriteModels(deps.db(), owner, session.userId, favoriteOrderOf(body.order), deps.now());
  const model = chatModelOf(body);
  if (!isRecord(body) || model === null || typeof body.favorite !== 'boolean') throw new ApiError(INVALID_FAVORITE, 400);
  return setFavoriteModel(deps.db(), owner, session.userId, { model, favorite: body.favorite }, deps.now());
}

export async function saveFavoriteModel(deps: ChatsDeps, caller: Caller, body: unknown): Promise<{ favorites: ChatModel[] }> {
  const favorites = await changedFavorites(deps, caller, body);
  if (favorites === null) throw new ApiError(TOO_MANY_FAVORITES, 409);
  deps.live?.person(caller.owner, caller.session.userId);
  return { favorites };
}
