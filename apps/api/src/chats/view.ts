import { agentOrderOf, chatSortOf, isChatGroupBy, type ChatListView } from '@metro-labs/core/chat-tags';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { chatViewOf, setChatView } from '../db/chat-views.js';
import type { Caller, ChatsDeps } from './read.js';

const INVALID = 'groupBy is project, status, priority, label or null';
const INVALID_SORT = 'sort is {by: status, created, updated or priority, direction: asc or desc}';
const INVALID_AGENTS = 'agents is a list of up to 200 agent ids, each once';

export const readChatView = async (deps: ChatsDeps, caller: Caller): Promise<{ view: ChatListView }> => ({ view: await chatViewOf(deps.db(), caller.owner, caller.session.userId) });

export async function saveChatView(deps: ChatsDeps, caller: Caller, body: unknown): Promise<{ view: ChatListView }> {
  if (!isRecord(body) || !isChatGroupBy(body.groupBy)) throw new ApiError(INVALID, 400);
  const sort = body.sort === undefined ? null : chatSortOf(body.sort);
  if (body.sort !== undefined && sort === null) throw new ApiError(INVALID_SORT, 400);
  const agents = body.agents === undefined ? null : agentOrderOf(body.agents);
  if (body.agents !== undefined && agents === null) throw new ApiError(INVALID_AGENTS, 400);
  await setChatView(deps.db(), caller.owner, caller.session.userId, { groupBy: body.groupBy, sort, agents }, deps.now());
  deps.live?.person(caller.owner, caller.session.userId);
  return readChatView(deps, caller);
}
