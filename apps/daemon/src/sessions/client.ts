import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { chatSessionIdOf } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentCall, MetroApiRefusal, type MetroApi } from '../connectors/metro-api.js';
import type { FetchedChunk, FetchedFile, FetchFiles, FileAsk } from './fetch.js';
import type { KnownFile, SaveOutcome, SentFile } from './mirror.js';

const SAVE_TIMEOUT_MS = 60_000;
const HASHES_ANSWER_MAX = 16 * 1024 * 1024;
const SAVE_ANSWER_MAX = 256 * 1024;
const READ_ANSWER_MAX = 8 * 1024 * 1024;
const READ_FILES_ANSWER_MAX = 12 * 1024 * 1024;
const LEDGER_ANSWER_MAX = 1024 * 1024;
const HISTORY_ANSWER_MAX = 4 * 1024 * 1024;
const HISTORY_TIMEOUT_MS = 8_000;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function knownOf(value: unknown): KnownFile | null {
  if (!isRecord(value) || typeof value.path !== 'string' || typeof value.size !== 'number') return null;
  const chunks = listOf(value.chunks).filter((c): c is [number, string] => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'string');
  return {
    path: value.path,
    size: value.size,
    compactAt: typeof value.compactAt === 'number' ? value.compactAt : null,
    deleted: value.deleted === true,
    kind: typeof value.kind === 'string' ? value.kind : '',
    chat: typeof value.chat === 'string' ? value.chat : null,
    chunks,
  };
}

function outcomeOf(value: unknown): SaveOutcome | null {
  if (!isRecord(value) || typeof value.path !== 'string') return null;
  return {
    path: value.path,
    ...(typeof value.size === 'number' ? { size: value.size } : {}),
    ...(value.deleted === true ? { deleted: true } : {}),
    ...(typeof value.refused === 'string' ? { refused: value.refused } : {}),
  };
}

export async function knownFiles(api: MetroApi, key: AgentKey, paths: string[]): Promise<KnownFile[]> {
  const answer = await agentCall(api, key, '/api/agents/sessions/hashes', { paths }, { answerMax: HASHES_ANSWER_MAX });
  return listOf(answer.files).map(knownOf).filter((file): file is KnownFile => file !== null);
}

export async function saveFiles(api: MetroApi, key: AgentKey, files: SentFile[]): Promise<SaveOutcome[]> {
  const answer = await agentCall(api, key, '/api/agents/sessions/save', { files }, { timeoutMs: SAVE_TIMEOUT_MS, answerMax: SAVE_ANSWER_MAX });
  return listOf(answer.files).map(outcomeOf).filter((outcome): outcome is SaveOutcome => outcome !== null);
}

export async function saveLedger(api: MetroApi, key: AgentKey, ledger: Record<string, unknown>): Promise<void> {
  await agentCall(api, key, '/api/agents/sessions/ledger', { ledger });
}

export async function saveChatSession(api: MetroApi, key: AgentKey, chat: string, session: string): Promise<void> {
  await agentCall(api, key, '/api/agents/chats/session', { chat, session });
}

export async function readChatSession(api: MetroApi, key: AgentKey, chat: string): Promise<string | null> {
  const answer = await agentCall(api, key, '/api/agents/chats/session/read', { chat });
  if (answer.session === null) return null;
  const session = chatSessionIdOf(answer.session);
  if (session === null) throw new ApiError('api.metro.box sent a chat session Metro cannot read.', 503);
  return session;
}

async function readChatHistory(api: MetroApi, key: AgentKey, chat: string, before: string): Promise<unknown[]> {
  return listOf((await agentCall(api, key, '/api/agents/chats/history', { chat, before }, { answerMax: HISTORY_ANSWER_MAX, timeoutMs: HISTORY_TIMEOUT_MS })).history);
}

interface ChatSessionCalls {
  read: (chat: string) => Promise<string | null>;
  save: (chat: string, session: string) => Promise<void>;
  gone: (err: unknown) => boolean;
  history: (chat: string, before: string) => Promise<unknown[]>;
}

export function chatSessionStore(api: MetroApi, key: () => AgentKey | null): ChatSessionCalls {
  const signer = (): AgentKey => {
    const found = key();
    if (found === null) throw new Error('this box has no agent key yet, so Metro cannot read or keep the session of a chat');
    return found;
  };
  return {
    read: (chat) => readChatSession(api, signer(), chat),
    save: (chat, session) => saveChatSession(api, signer(), chat, session),
    history: (chat, before) => readChatHistory(api, signer(), chat, before),
    gone: (err) => err instanceof MetroApiRefusal && err.upstreamStatus === 404,
  };
}

export async function sessionFiles(api: MetroApi, key: AgentKey, session: string): Promise<KnownFile[]> {
  const answer = await agentCall(api, key, '/api/agents/sessions/hashes', { session }, { answerMax: HASHES_ANSWER_MAX });
  return listOf(answer.files).map(knownOf).filter((file): file is KnownFile => file !== null);
}

const chunksOf = (value: unknown): FetchedChunk[] =>
  listOf(value).flatMap((chunk) => (isRecord(chunk) && typeof chunk.seq === 'number' && typeof chunk.data === 'string' ? [{ seq: chunk.seq, data: Buffer.from(chunk.data, 'base64') }] : []));

function fetchedOf(value: unknown): FetchedFile | null {
  if (!isRecord(value) || typeof value.path !== 'string') return null;
  return { path: value.path, gone: value.missing === true || value.deleted === true || value.unreadable === true, chunks: chunksOf(value.chunks) };
}

async function readOne(api: MetroApi, key: AgentKey, ask: FileAsk): Promise<FetchedFile> {
  try {
    const answer = await agentCall(api, key, '/api/agents/sessions/read', { path: ask.path, from: ask.from }, { timeoutMs: SAVE_TIMEOUT_MS, answerMax: READ_ANSWER_MAX });
    return { path: ask.path, gone: answer.deleted === true, chunks: chunksOf(answer.chunks) };
  } catch (err) {
    if (err instanceof MetroApiRefusal && err.upstreamStatus === 404) return { path: ask.path, gone: true, chunks: [] };
    throw err;
  }
}

async function readMany(api: MetroApi, key: AgentKey, asks: FileAsk[]): Promise<FetchedFile[]> {
  const answer = await agentCall(api, key, '/api/agents/sessions/read-files', { files: asks }, { timeoutMs: SAVE_TIMEOUT_MS, answerMax: READ_FILES_ANSWER_MAX });
  return listOf(answer.files).map(fetchedOf).filter((file): file is FetchedFile => file !== null);
}

export const rateLimited = (err: unknown): boolean => err instanceof MetroApiRefusal && err.upstreamStatus === 429;

export const transientFailure = (err: unknown): boolean =>
  err instanceof MetroApiRefusal ? err.upstreamStatus === 429 || err.upstreamStatus >= 500 : err instanceof ApiError && err.status === 503;

const olderApi = (err: unknown): boolean => err instanceof MetroApiRefusal && (err.upstreamStatus === 400 || err.upstreamStatus === 404 || err.upstreamStatus === 405);

export function fileReader(api: MetroApi, key: () => AgentKey): FetchFiles {
  let older = false;
  return async (asks) => {
    const first = asks[0];
    if (first === undefined) return [];
    if (!older) {
      try {
        return await readMany(api, key(), asks);
      } catch (err) {
        if (!olderApi(err)) throw err;
        older = true;
        log.info({}, 'sessions: api.metro.box reads one session file a request, so this fetch asks for each file on its own');
      }
    }
    return [await readOne(api, key(), first)];
  };
}

export async function readLedger(api: MetroApi, key: AgentKey): Promise<Record<string, unknown> | null> {
  const answer = await agentCall(api, key, '/api/agents/sessions/ledger/read', {}, { answerMax: LEDGER_ANSWER_MAX });
  return isRecord(answer.ledger) ? answer.ledger : null;
}
