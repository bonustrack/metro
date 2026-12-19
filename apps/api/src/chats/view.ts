import { agentOrderOf, chatSortOf, isChatGroupBy, sectionOrdersOf, type ChatListView } from '@metro-labs/core/chat-tags';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { chatViewOf, setChatView } from '../db/chat-views.js';
import type { Caller, ChatsDeps } from './read.js';

const INVALID = 'groupBy is project, status, priority, label or null';
const INVALID_SORT = 'sort is {by: status, created, updated or priority, direction: asc or desc}';
const INVALID_AGENTS = 'agents is a list of up to 200 agent ids, each once';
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
  await setChatView(deps.db(), caller.owner, caller.session.userId, { groupBy: body.groupBy, sort, agents, sections }, deps.now());
  deps.live?.person(caller.owner, caller.session.userId);
  return readChatView(deps, caller);
}
