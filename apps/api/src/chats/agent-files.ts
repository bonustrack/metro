import type { ChatFile } from '@metro-labs/core/chat';
import { plainFile } from '@metro-labs/core/chat-image';
import { parseId } from '@metro-labs/core/ids';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { ApiError } from '@metro-labs/http/api-error';
import { signChatTicket } from '@metro-labs/http/chat-ticket';
import { chatAgentOf, messagesOf, type ChatRow, type MessageRow } from '../db/chats.js';
import type { Database } from '../db/client.js';
import { agentChat, type AgentChatsDeps } from './agent-chat.js';
import { messageView, type ChatKeys, type MessageView } from './model.js';
import { keysOf } from './read.js';

export const FILE_PATH = '/api/agents/chats/file';
const KEPT_MS = 8 * 24 * 60 * 60_000;
const SOURCES_MAX = 5;
const NO_FILE = 'no such file in this chat, or it is older than the 7 days files are kept';

interface Found {
  row: MessageRow;
  file: ChatFile;
}

const filesOf = (view: MessageView): ChatFile[] => [...view.files, ...(view.reply?.parts ?? []).flatMap((part) => (part.type === 'file' ? [part.file] : []))];

async function findFile(db: Database, keys: ChatKeys, chat: ChatRow, id: string, since: number): Promise<Found | null> {
  let before: number | undefined;
  for (;;) {
    const rows = await messagesOf(db, chat.id, before);
    for (const row of [...rows].reverse()) {
      if (row.at < since) return null;
      const file = row.role === 'user' || row.role === 'assistant' ? filesOf(messageView(keys, chat.owner, row)).find((one) => one.id === id) : undefined;
      if (file !== undefined) return { row, file };
    }
    const oldest = rows[0];
    if (oldest === undefined) return null;
    before = oldest.seq;
  }
}

const holdersOf = (chat: ChatRow, { row }: Found): string[] => [...new Set([...(typeof row.agent === 'string' ? [row.agent] : Object.keys(row.asked ?? {})), chat.agent])];

export async function lendFile(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const db = deps.db();
  const { chat, input } = await agentChat(db, identity, body);
  const id = parseId(input.file);
  if (id === null) throw new ApiError('file is required', 400);
  const keys = keysOf(deps);
  const now = deps.now();
  const found = chat.agents.length < 2 ? null : await findFile(db, keys, chat, id, now - KEPT_MS);
  if (found === null) throw new ApiError(NO_FILE, 404);
  const sources: { host: string; ticket: string }[] = [];
  for (const agent of holdersOf(chat, found).filter((one) => one !== identity.agent).slice(0, SOURCES_MAX)) {
    const host = (await chatAgentOf(db, chat.owner, agent))?.host ?? null;
    if (host === null) continue;
    const claims = { organization: chat.owner, agent, chat: chat.id, user: chat.createdBy, name: 'Metro', email: null, admin: false, act: 'file' as const, message: null, digest: null, files: [found.file], group: false };
    sources.push({ host, ticket: signChatTicket(keys.signer, claims, now) });
  }
  return { message: found.row.id, file: plainFile(found.file), sources };
}
