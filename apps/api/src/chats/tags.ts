import { chatTagsChangeOf, cleanChatTag, isTagName, tagsEventOf, CHAT_LABELS_MAX, CHAT_PRIORITIES, CHAT_TAG_MAX, type ChatTagKind, type ChatTagOptions, type ChatTagUsage, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import { createTag, deleteTag, renameTag, tagUsage, TagTaken } from '../db/chat-tag-edits.js';
import { setChatTags, tagOptions, TagLimit, type TagScope } from '../db/chat-tags.js';
import { admin } from '../roles/roles.js';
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

export async function saveChatTags(db: Database, keys: ChatKeys, chat: ChatRow, change: ChatTagsChange, by: string | null, now: number, agent: string | null = null): Promise<TagsAnswer> {
  try {
    const { before, after } = await setChatTags(db, chat, change, by, now);
    const event = tagsEventOf(before, after);
    if (event !== null) await noteEvent(db, keys, chat, event, by, now, agent);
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

export const listTagUsage = (deps: ChatsDeps, caller: Caller): Promise<ChatTagUsage> => tagUsage(deps.db(), caller.owner);

function nameOf(raw: unknown): string {
  if (isTagName(raw)) return cleanChatTag(raw);
  throw new ApiError(`A name has 1 to ${String(CHAT_TAG_MAX)} characters.`, 400);
}

function nameInPath(raw: string): string {
  const unknown = new ApiError('no such name', 404);
  try {
    const name = decodeURIComponent(raw);
    if (name.includes('\0')) throw unknown;
    return name.trim();
  } catch {
    throw unknown;
  }
}

async function edited(deps: ChatsDeps, caller: Caller, kind: ChatTagKind, edit: (db: Database, scope: TagScope) => Promise<unknown>): Promise<ChatTagUsage> {
  admin(caller, 'change the projects, statuses and labels');
  const by = caller.session.userId;
  try {
    if ((await edit(deps.db(), { owner: caller.owner, by, now: deps.now() })) === false) throw new ApiError(`This ${kind} does not exist any more.`, 404);
  } catch (err) {
    if (err instanceof TagLimit || err instanceof TagTaken) throw new ApiError(err.message, 409);
    if (isUniqueViolation(err)) throw new ApiError(`This ${kind} already exists.`, 409);
    throw err;
  }
  deps.live?.everyone(caller.owner);
  log.info({ owner: caller.owner, kind, by }, 'chats: the organization names of projects, statuses or labels changed');
  return tagUsage(deps.db(), caller.owner);
}

const bodyName = (body: unknown): string => nameOf(isRecord(body) ? body.name : undefined);

export const addOrgTag = (deps: ChatsDeps, caller: Caller, kind: ChatTagKind, body: unknown): Promise<ChatTagUsage> => edited(deps, caller, kind, (db, scope) => createTag(db, scope, kind, bodyName(body)));

export const renameOrgTag = (deps: ChatsDeps, caller: Caller, kind: ChatTagKind, name: string, body: unknown): Promise<ChatTagUsage> => edited(deps, caller, kind, (db, scope) => renameTag(db, scope, kind, nameInPath(name), bodyName(body)));

export const removeOrgTag = (deps: ChatsDeps, caller: Caller, kind: ChatTagKind, name: string): Promise<ChatTagUsage> => edited(deps, caller, kind, (db, scope) => deleteTag(db, scope, kind, nameInPath(name)));
