import { chatTagsChangeOf, tagsEventOf, CHAT_LABELS_MAX, CHAT_PRIORITIES, CHAT_TAG_MAX, type ChatTagOptions, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { setChatTags, tagOptions, TagLimit } from '../db/chat-tags.js';
import type { ChatRow } from '../db/chats.js';
import type { Database } from '../db/client.js';
import type { ChatKeys } from './model.js';
import { openChat, writable, type Caller, type ChatsDeps } from './read.js';
import { noteEvent } from './write.js';

const INVALID = `project and status are a name of at most ${String(CHAT_TAG_MAX)} characters or null, priority is ${CHAT_PRIORITIES.join(', ')} or null, and labels a list of at most ${String(CHAT_LABELS_MAX)} names`;

export interface TagsAnswer {
  tags: ChatTags;
  options: ChatTagOptions;
  changed: boolean;
}

export function tagsChangeOf(body: unknown): ChatTagsChange {
  const change = chatTagsChangeOf(body);
  if (change === null) throw new ApiError(INVALID, 400);
  return change;
}

export async function saveChatTags(db: Database, keys: ChatKeys, chat: ChatRow, change: ChatTagsChange, by: string | null, now: number): Promise<TagsAnswer> {
  try {
    const { before, after } = await setChatTags(db, chat, change, by, now);
    const event = tagsEventOf(before, after);
    if (event !== null) await noteEvent(db, keys, chat, event, by, now);
    return { tags: after, options: await tagOptions(db, chat.owner), changed: event !== null };
  } catch (err) {
    if (err instanceof TagLimit) throw new ApiError(`${err.message}. Use one of them.`, 409);
    throw err;
  }
}

export const listChatTags = (deps: ChatsDeps, caller: Caller): Promise<ChatTagOptions> => tagOptions(deps.db(), caller.owner);

export async function changeChatTags(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown): Promise<TagsAnswer> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  const answer = await saveChatTags(deps.db(), open.keys, open.row, tagsChangeOf(body), caller.session.userId, deps.now());
  if (answer.changed) {
    deps.live?.chat(caller.owner, open.row.id);
    log.info({ chat: open.row.id, by: caller.session.userId }, 'chats: the project, status, priority or labels of a chat changed');
  }
  return answer;
}
