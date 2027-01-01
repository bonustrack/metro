import { parseId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { waitingMessage, withdrawMessage } from '../db/chat-withdraw.js';
import type { MessageRow } from '../db/chats.js';
import { openChat, writable, type Caller, type ChatsDeps, type OpenChat } from './read.js';

const ANSWERED = 'The agent already started on this message, so it stays in the chat.';
const UNSURE = "The agent's server did not say that it let go of this message, so it stays in the chat. Try again.";

function taken<T>(outcome: T | 'gone' | 'answered'): T {
  if (outcome === 'gone') throw new ApiError('no such message', 404);
  if (outcome === 'answered') throw new ApiError(ANSWERED, 409);
  return outcome;
}

async function letGo(deps: ChatsDeps, caller: Caller, { row }: OpenChat, { id, asked }: MessageRow): Promise<void> {
  const agents = row.agents.filter((agent) => !asked || agent in asked);
  const held = (await deps.agents?.held(row, agents, id, caller)) ?? 'no';
  if (held === 'yes') throw new ApiError(ANSWERED, 409);
  if (held === 'unsure') throw new ApiError(UNSURE, 503);
}

export async function removeMessage(deps: ChatsDeps, caller: Caller, rawId: string, rawMessage: string): Promise<{ removed: true }> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  const id = parseId(rawMessage) ?? '';
  const author = caller.session.userId;
  await letGo(deps, caller, open, taken(await waitingMessage(deps.db(), open.row.id, id, author)));
  taken(await withdrawMessage(deps.db(), open.row.id, id, author));
  deps.live?.chat(caller.owner, open.row.id);
  log.info({ chat: open.row.id, message: id }, 'chats: a person took back a message no agent had answered');
  return { removed: true };
}
