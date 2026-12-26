import { chatTagOptionsOf, chatTagsChangeOf, chatTagsOf, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatProcess } from './process.js';
import { renameFromLine, type RenameChat } from './rename.js';

export type ChatTagsCall = (chat: string, change: ChatTagsChange) => Promise<Record<string, unknown>>;

interface Asking {
  chat: string;
  send: (value: Record<string, unknown>) => void;
}

const ASK_ID_RE = /^t[0-9]{1,12}$/;
const NOT_SET_UP = 'This server cannot change the chat on metro.box yet.';
const NOT_TAKEN = 'metro.box did not take the change. Try again later.';

export function tagsFromLine(proc: Asking, value: Record<string, unknown>, call: ChatTagsCall | undefined): void {
  const id = typeof value.id === 'string' && ASK_ID_RE.test(value.id) ? value.id : null;
  if (id === null) return;
  const change = chatTagsChangeOf(value.change);
  if (call === undefined || change === null) {
    proc.send({ t: 'tags', id, error: call === undefined ? NOT_SET_UP : 'The project, status, priority or labels were not valid.' });
    return;
  }
  call(proc.chat, change)
    .then((answer) => {
      proc.send({ t: 'tags', id, tags: chatTagsOf(answer.tags), options: chatTagOptionsOf(answer.options), changed: answer.changed === true });
    })
    .catch((err: unknown) => {
      log.warn({ chat: proc.chat, err: errMsg(err) }, 'chat: metro.box did not answer about the project, status and labels');
      proc.send({ t: 'tags', id, error: err instanceof ApiError ? err.message : NOT_TAKEN });
    });
}

const isFieldLine = (value: Record<string, unknown>): boolean => value.t === 'title' || value.t === 'tags';

export function fieldLine(proc: Asking, value: Record<string, unknown>, deps: { rename?: RenameChat; tags?: ChatTagsCall }): void {
  if (value.t === 'title') renameFromLine(proc.chat, value.title, deps.rename);
  else tagsFromLine(proc, value, deps.tags);
}

export const isMetaLine = (value: Record<string, unknown>): boolean => value.t === 'session' || isFieldLine(value);

export function metaLine(proc: ChatProcess, value: Record<string, unknown>, deps: { sessions: { keep: (chat: string, id: string) => void }; rename?: RenameChat; tags?: ChatTagsCall }): void {
  if (proc.ephemeral) return;
  if (value.t === 'session' && typeof value.id === 'string') deps.sessions.keep(proc.chat, value.id);
  else if (isFieldLine(value)) fieldLine(proc, value, deps);
}
