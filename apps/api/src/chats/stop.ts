import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { stopRuns } from '../db/chat-runs.js';
import { openChat, writable, type Caller, type ChatsDeps } from './read.js';
import { noteEvent } from './write.js';

export async function stopAll(deps: ChatsDeps, caller: Caller, rawId: string): Promise<{ stopped: boolean }> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  if (caller.guest === true) throw new ApiError('Only a member of the organization can stop every agent.', 403);
  const by = caller.session.userId;
  await stopRuns(deps.db(), open.row.id);
  deps.agents?.halt(open.row, open.row.agents, by);
  await noteEvent(deps.db(), open.keys, open.row, { kind: 'stopped' }, by, deps.now());
  deps.live?.chat(caller.owner, open.row.id);
  log.info({ chat: open.row.id, by, agents: open.row.agents.length }, 'chats: every agent of a chat was stopped');
  return { stopped: true };
}
