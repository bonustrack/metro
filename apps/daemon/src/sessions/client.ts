import { isRecord } from '@metro-labs/core/is-record';
import { sessionIdOf } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentCall, MetroApiRefusal, type MetroApi } from '../connectors/metro-api.js';
import type { KnownFile, SaveOutcome, SentFile } from './mirror.js';

const SAVE_TIMEOUT_MS = 60_000;
const HASHES_ANSWER_MAX = 16 * 1024 * 1024;
const SAVE_ANSWER_MAX = 256 * 1024;
const READ_ANSWER_MAX = 8 * 1024 * 1024;
const LEDGER_ANSWER_MAX = 1024 * 1024;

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
  const session = sessionIdOf(answer.session);
  if (session === null) throw new ApiError('api.metro.box sent a chat session Metro cannot read.', 503);
  return session;
}

export function chatSessionStore(api: MetroApi, key: () => AgentKey | null): { read: (chat: string) => Promise<string | null>; save: (chat: string, session: string) => Promise<void>; gone: (err: unknown) => boolean } {
  const signer = (): AgentKey => {
    const found = key();
    if (found === null) throw new Error('this box has no agent key yet, so Metro cannot read or keep the session of a chat');
    return found;
  };
  return {
    read: (chat) => readChatSession(api, signer(), chat),
    save: (chat, session) => saveChatSession(api, signer(), chat, session),
    gone: (err) => err instanceof MetroApiRefusal && err.upstreamStatus === 404,
  };
}

export async function sessionFiles(api: MetroApi, key: AgentKey, session: string): Promise<KnownFile[]> {
  const answer = await agentCall(api, key, '/api/agents/sessions/hashes', { session }, { answerMax: HASHES_ANSWER_MAX });
  return listOf(answer.files).map(knownOf).filter((file): file is KnownFile => file !== null);
}

export async function fileChunks(api: MetroApi, key: AgentKey, path: string, from: number): Promise<{ seq: number; data: Buffer }[]> {
  const answer = await agentCall(api, key, '/api/agents/sessions/read', { path, from }, { timeoutMs: SAVE_TIMEOUT_MS, answerMax: READ_ANSWER_MAX });
  return listOf(answer.chunks).flatMap((chunk) => (isRecord(chunk) && typeof chunk.seq === 'number' && typeof chunk.data === 'string' ? [{ seq: chunk.seq, data: Buffer.from(chunk.data, 'base64') }] : []));
}

export async function readLedger(api: MetroApi, key: AgentKey): Promise<Record<string, unknown> | null> {
  const answer = await agentCall(api, key, '/api/agents/sessions/ledger/read', {}, { answerMax: LEDGER_ANSWER_MAX });
  return isRecord(answer.ledger) ? answer.ledger : null;
}
