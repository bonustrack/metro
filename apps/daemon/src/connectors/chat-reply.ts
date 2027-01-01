import { fitReply } from '@metro-labs/core/chat';
import type { ChatTagsChange } from '@metro-labs/core/chat-tags';
import { ApiError } from '@metro-labs/http/api-error';
import type { WorkerSaved } from '../chat/worker-pool.js';
import type { SavedPost, SavedReply } from '../chat/delivery.js';
import { readAgentKey, type AgentKey } from './agent-key.js';
import { agentCall, METRO_API, MetroApiRefusal, type MetroApi } from './metro-api.js';

const PATH = '/api/agents/chats/reply';
const POST_PATH = '/api/agents/chats/post';
const RUN_PATH = '/api/agents/chats/run';
const TITLE_PATH = '/api/agents/chats/title';
const TAGS_PATH = '/api/agents/chats/tags';
const WORKERS_PATH = '/api/agents/chats/workers';
const WORKER_PATH = '/api/agents/chats/worker';
const WORKER_BYTES_MAX = 300 * 1024;
const FILE_PATH = '/api/agents/chats/file';
const NOTES_PATH = '/api/agents/chats/notes';
const NOTES_ANSWER_MAX = 512 * 1024;
const SESSIONS_PATH = '/api/agents/chats/sessions';
const SESSIONS_ANSWER_MAX = 1024 * 1024;
const TIMEOUT_MS = 30_000;
const RETRIED: ReadonlySet<number> = new Set([401, 408, 425, 429]);

export async function postChatReply({ chat, message, answers, reply }: SavedReply, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<void> {
  if (key === null) throw new Error('this box has no agent key yet, so metro.box cannot take the reply');
  await agentCall(api, key, PATH, { chat, message, answers, reply }, { timeoutMs: TIMEOUT_MS });
}

export async function postChatFollowUp({ chat, id, after, reply }: SavedPost, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<void> {
  if (key === null) throw new Error('this box has no agent key yet, so metro.box cannot take the message');
  await agentCall(api, key, POST_PATH, { chat, id, after, reply }, { timeoutMs: TIMEOUT_MS });
}

export async function postChatRun(body: Record<string, unknown>, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<Record<string, unknown>> {
  if (key === null) throw new Error('this box has no agent key yet, so metro.box cannot take what the agent did');
  return agentCall(api, key, RUN_PATH, body, { timeoutMs: TIMEOUT_MS });
}

export async function postChatTitle(chat: string, title: string, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<void> {
  if (key === null) throw new Error('this box has no agent key yet, so metro.box cannot rename the chat');
  await agentCall(api, key, TITLE_PATH, { chat, title }, { timeoutMs: TIMEOUT_MS });
}

export function postChatTags(chat: string, change: ChatTagsChange, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<Record<string, unknown>> {
  if (key === null) return Promise.reject(new ApiError('This server is not linked to metro.box yet, so it cannot read or change the chat there.', 409));
  return agentCall(api, key, TAGS_PATH, { chat, ...change }, { timeoutMs: TIMEOUT_MS });
}

export async function browserAllowed(chat: string, proof: { by: string } | { ticket: string }): Promise<boolean> {
  const key = readAgentKey();
  if (key === null) return false;
  const reply = await agentCall(METRO_API, key, '/api/agents/chats/browser', { chat, ...proof }, { timeoutMs: 5_000 });
  return reply.allowed === true;
}

export async function postChatWorkers(chat: string, running: boolean, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<void> {
  if (key === null) throw new Error('this box has no agent key yet, so metro.box cannot show that workers run');
  await agentCall(api, key, WORKERS_PATH, { chat, running }, { timeoutMs: TIMEOUT_MS });
}

export async function postChatWorker(saved: WorkerSaved, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<void> {
  if (key === null) throw new Error('this box has no agent key yet, so metro.box cannot keep the steps of a worker');
  await agentCall(api, key, WORKER_PATH, { ...saved, reply: fitReply(saved.reply, WORKER_BYTES_MAX) }, { timeoutMs: TIMEOUT_MS });
}

export function postChatSessions(act: 'list' | 'read' | 'send', body: Record<string, unknown>, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<Record<string, unknown>> {
  if (key === null) return Promise.reject(new ApiError('This server is not linked to metro.box yet, so this chat can reach no other chat.', 409));
  return agentCall(api, key, `${SESSIONS_PATH}/${act}`, body, { timeoutMs: TIMEOUT_MS, answerMax: SESSIONS_ANSWER_MAX });
}

export function askChatFile(chat: string, file: string, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<Record<string, unknown>> {
  if (key === null) return Promise.reject(new ApiError('This server is not linked to metro.box yet, so it cannot ask for a file.', 409));
  return agentCall(api, key, FILE_PATH, { chat, file }, { timeoutMs: TIMEOUT_MS });
}

export function postChatNotes(chat: string, change: Record<string, unknown>, api: MetroApi = METRO_API, key: AgentKey | null = readAgentKey()): Promise<Record<string, unknown>> {
  if (key === null) return Promise.reject(new ApiError('This server is not linked to metro.box yet, so it cannot reach the notes of the chat.', 409));
  return agentCall(api, key, NOTES_PATH, { ...change, chat }, { timeoutMs: TIMEOUT_MS, answerMax: NOTES_ANSWER_MAX });
}

export const enrolledServer = (key: AgentKey | null = readAgentKey()): string | null => key?.enrollment?.server ?? null;

export const replyRefused = (err: unknown): boolean =>
  err instanceof MetroApiRefusal && err.upstreamStatus >= 400 && err.upstreamStatus < 500 && !RETRIED.has(err.upstreamStatus);

export const postLimited = (err: unknown): boolean => err instanceof MetroApiRefusal && err.upstreamStatus === 429 && err.code === 'post_limit';

export const chatGone = (err: unknown): boolean => err instanceof MetroApiRefusal && (err.upstreamStatus === 403 || err.upstreamStatus === 404);
