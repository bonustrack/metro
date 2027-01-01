import { chatReplyOf, type ChatReply } from '@metro-labs/core/chat';
import { recheckNote } from '@metro-labs/core/chat-agents';
import { parseId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { ApiError } from '@metro-labs/http/api-error';
import { endRun, renewRun, type RunEnd, type RunOutcome } from '../db/chat-runs.js';
import { messageOf, type ChatRow, type NewMessage } from '../db/chats.js';
import { agentChat, type AgentChatsDeps } from './agent-chat.js';
import { batchOf, type Open } from './heard.js';
import { sealBody } from './model.js';
import { keysOf } from './read.js';

export const RUN_PATH = '/api/agents/chats/run';
const GONE = 'this run ended, so nothing more is taken from it';

interface Key {
  chat: string;
  agent: string;
  run: string;
}

function endOf(input: Record<string, unknown>): { failed: true } | { pass: true } | { reply: ChatReply } {
  if (input.pass === true) return { pass: true };
  if (input.failed === true) return { failed: true };
  const reply = chatReplyOf(input.reply);
  if (reply === null) throw new ApiError('one of alive, pass, failed or reply is required', 400);
  return { reply };
}

const draftOf = (open: Open, agent: string, reply: ChatReply, now: number): RunEnd => ({
  draft: ({ id, person }): NewMessage => ({ id, chat: open.row.id, role: 'assistant', author: null, replyTo: null, answeredBy: null, body: sealBody(open.keys, open.row.owner, open.row.id, id, reply), at: now, agent, forUser: person }),
});

async function finish(deps: AgentChatsDeps, open: Open, key: Key, end: RunEnd): Promise<{ outcome: RunOutcome['kind']; recheck?: { text: string; context: string } }> {
  for (;;) {
    const outcome = await endRun(deps.db(), key, end, deps.now());
    if (outcome.kind !== 'recheck') return { outcome: outcome.kind };
    const { items, omitted } = await batchOf(deps.db(), open, key.agent, outcome);
    if (items.length > 0) return { outcome: 'recheck', recheck: { text: recheckNote(omitted), context: JSON.stringify(items) } };
  }
}

async function keepAlive(deps: AgentChatsDeps, key: Key): Promise<{ alive: true }> {
  if (!(await renewRun(deps.db(), key.chat, key.agent, key.run, deps.now()))) throw new ApiError(GONE, 409);
  return { alive: true };
}

async function postedBefore(deps: AgentChatsDeps, chat: ChatRow, key: Key): Promise<boolean> {
  const kept = await messageOf(deps.db(), chat.id, key.run);
  return kept?.role === 'assistant' && kept.agent === key.agent;
}

async function endedBy(deps: AgentChatsDeps, chat: ChatRow, key: Key, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const end = endOf(input);
  const open: Open = { row: chat, keys: keysOf(deps) };
  const { outcome, recheck } = await finish(deps, open, key, 'reply' in end ? draftOf(open, key.agent, end.reply, deps.now()) : end);
  if (outcome === 'gone' && !('reply' in end && (await postedBefore(deps, chat, key)))) throw new ApiError(GONE, 409);
  deps.live?.chat(chat.owner, chat.id);
  deps.agents?.wake();
  log.info({ ...key, outcome }, 'chats: an agent ended a run');
  return recheck === undefined ? { outcome: outcome === 'gone' ? 'posted' : outcome } : { outcome, recheck };
}

export async function saveRun(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<Record<string, unknown>> {
  const { chat, input } = await agentChat(deps.db(), identity, body);
  const run = parseId(input.run);
  if (run === null) throw new ApiError('run is required', 400);
  const key = { chat: chat.id, agent: identity.agent, run };
  return input.alive === true ? keepAlive(deps, key) : endedBy(deps, chat, key, input);
}
