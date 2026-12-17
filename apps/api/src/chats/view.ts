import { isChatGroupBy, type ChatListView } from '@metro-labs/core/chat-tags';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { chatViewOf, setChatView } from '../db/chat-views.js';
import type { Caller, ChatsDeps } from './read.js';

const INVALID = 'groupBy is project, status, priority, label or null';

export const readChatView = async (deps: ChatsDeps, caller: Caller): Promise<{ view: ChatListView }> => ({ view: await chatViewOf(deps.db(), caller.owner, caller.session.userId) });

export async function saveChatView(deps: ChatsDeps, caller: Caller, body: unknown): Promise<{ view: ChatListView }> {
  if (!isRecord(body) || !isChatGroupBy(body.groupBy)) throw new ApiError(INVALID, 400);
  const view = { groupBy: body.groupBy };
  await setChatView(deps.db(), caller.owner, caller.session.userId, view, deps.now());
  return { view };
}
