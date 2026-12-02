import { CHAT_QUEUE_MAX, isChatEffort, type ChatEffort, type ChatSender } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { chatMessageText } from './channel-text.js';
import { missingFilesOf, turnFilesOf, userContent, type MissingFile, type TurnFile, type UserContent } from './chat-files.js';

interface ChatInput {
  prompt: string;
  from: ChatSender | null;
  files: TurnFile[];
  missing: MissingFile[];
}

export interface ChatRequest {
  messages: ChatInput[];
  resume: string | null;
  effort: ChatEffort | null;
}

const SENDER_MAX = 254;

const short = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' && value.length <= SENDER_MAX ? value : null);

function senderOf(value: unknown): ChatSender | null {
  const name = isRecord(value) ? short(value.name) : null;
  return name === null || !isRecord(value) ? null : { name, email: short(value.email), ...(value.admin === true ? { admin: true } : {}) };
}

function inputOf(raw: unknown): ChatInput | null {
  if (!isRecord(raw) || typeof raw.prompt !== 'string') return null;
  const files = turnFilesOf(raw.files);
  const missing = missingFilesOf(raw.missing);
  if (raw.prompt.trim() === '' && files.length === 0 && missing.length === 0) return null;
  return { prompt: raw.prompt, from: senderOf(raw.from), files, missing };
}

const inputsOf = (line: Record<string, unknown>): ChatInput[] =>
  (Array.isArray(line.messages) ? line.messages.slice(0, CHAT_QUEUE_MAX) : [line]).map(inputOf).filter((input): input is ChatInput => input !== null);

export function requestOf(line: Record<string, unknown> | null): ChatRequest | null {
  if (line?.t !== 'turn') return null;
  const messages = inputsOf(line);
  if (messages.length === 0) return null;
  return { messages, resume: typeof line.resume === 'string' && line.resume !== '' ? line.resume : null, effort: isChatEffort(line.effort) ? line.effort : null };
}

export const requestContent = (request: ChatRequest): UserContent =>
  userContent(request.messages.map((m) => chatMessageText(m.from, m.prompt, m.files, m.missing)).join('\n\n'), request.messages.flatMap((m) => m.files));
