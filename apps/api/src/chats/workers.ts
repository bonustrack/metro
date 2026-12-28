import { chatReplyOf, type ChatReply } from '@metro-labs/core/chat';
import { WORKER_TASK_MAX, WORKER_TITLE_MAX, workerReport } from '@metro-labs/core/chat-workers';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { sealSecret } from '@metro-labs/connectors/secrets';
import { keepWorker } from '../db/chat-workers.js';
import { agentChat, type AgentChatsDeps } from './agent-chat.js';
import { keysOf } from './read.js';
import { workerPlace } from './worker-views.js';

export const WORKER_PATH = '/api/agents/chats/worker';
const CHOICE_MAX = 300;

interface WorkerFacts {
  title: string;
  task: string;
  choice: string;
  result: string;
  error: string | null;
  steps: number;
  tokens: number | null;
}

const text = (raw: unknown, max: number): string | null => (typeof raw === 'string' && raw.trim() !== '' && raw.length <= max ? raw : null);

function timesOf({ startedAt, running }: Record<string, unknown>): { startedAt: number; running: boolean } {
  if (typeof running !== 'boolean' || typeof startedAt !== 'number' || !Number.isSafeInteger(startedAt) || startedAt < 0) throw new ApiError('running and startedAt are required', 400);
  return { startedAt, running };
}

function textsOf(input: Record<string, unknown>): Pick<WorkerFacts, 'title' | 'task' | 'choice'> {
  const [title, task, choice] = [text(input.title, WORKER_TITLE_MAX), text(input.task, WORKER_TASK_MAX), text(input.choice, CHOICE_MAX)];
  if (title === null || task === null || choice === null) throw new ApiError('title, task and choice are required', 400);
  return { title, task, choice };
}

function savedOf(input: Record<string, unknown>): { id: string; facts: WorkerFacts; reply: ChatReply; running: boolean; startedAt: number } {
  const id = parseId(input.worker);
  const reply = chatReplyOf(input.reply);
  if (id === null || reply === null) throw new ApiError('worker and reply are required', 400);
  const { startedAt, running } = timesOf(input);
  const ended = running ? { result: '', error: null } : { result: workerReport(reply.parts), error: reply.error };
  const steps = reply.parts.filter((part) => part.type === 'tool').length;
  return { id, reply, running, startedAt, facts: { ...textsOf(input), ...ended, steps, tokens: reply.tokens ?? null } };
}

export async function saveWorker(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ kept: boolean }> {
  const db = deps.db();
  const { chat, input } = await agentChat(db, identity, body);
  const { id, facts, reply, running, startedAt } = savedOf(input);
  const { seal } = keysOf(deps);
  const kept = await keepWorker(db, {
    id, chat: chat.id, startedAt,
    facts: sealSecret(seal, chat.owner, workerPlace(chat.id, id, 'facts'), facts, 'chat'),
    reply: sealSecret(seal, chat.owner, workerPlace(chat.id, id, 'reply'), reply, 'chat'),
    state: running ? 'running' : reply.state,
    endedAt: running ? null : deps.now(),
  });
  if (kept && !running) deps.live?.chat(chat.owner, chat.id);
  return { kept };
}
