import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import type { AgentRequestDeps } from '../agent-request.js';
import type { Database } from '../db/client.js';
import { chatOf, type ChatRow } from '../db/chats.js';
import type { ChatsDeps } from './read.js';

export type AgentChatsDeps = ChatsDeps & AgentRequestDeps;

export async function chatServedBy(db: Database, identity: AgentKeyRow, chat: string): Promise<ChatRow | null> {
  const found = await chatOf(db, identity.owner, chat);
  return found?.agents.includes(identity.agent) === true ? found : null;
}

export async function agentChat(db: Database, identity: AgentKeyRow, body: unknown): Promise<{ chat: ChatRow; input: Record<string, unknown> }> {
  const input = isRecord(body) ? body : {};
  const chatId = parseId(input.chat);
  if (chatId === null) throw new ApiError('chat is required', 400);
  const chat = await chatServedBy(db, identity, chatId);
  if (chat === null) throw new ApiError('no such chat for this agent', 404);
  return { chat, input };
}
