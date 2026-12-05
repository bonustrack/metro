import { CHAT_QUEUE_MAX, chatModelOf, isChatEffort, type ChatEffort, type ChatModel, type ChatSender } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { chatMessageText, skillCommandText, skillLoadText } from './channel-text.js';
import { missingFilesOf, turnFilesOf, userContent, type MissingFile, type TurnFile, type UserContent } from './chat-files.js';
import type { SkillLoader } from './chat-skill-load.js';
import { NO_SKILLS, orgSkillCallOf, skillCallOf, type SkillNames } from './chat-skills.js';

interface ChatInput {
  prompt: string;
  from: ChatSender | null;
  files: TurnFile[];
  missing: MissingFile[];
}

export interface ChatRequest {
  id: string | null;
  messages: ChatInput[];
  resume: string | null;
  effort: ChatEffort | null;
  model: ChatModel | null;
}

export type TurnRequest = ChatRequest & { id: string };

const TURN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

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
  const id = typeof line.id === 'string' && TURN_ID_RE.test(line.id) ? line.id : null;
  const resume = typeof line.resume === 'string' && line.resume !== '' ? line.resume : null;
  return { id, messages, resume, effort: isChatEffort(line.effort) ? line.effort : null, model: chatModelOf(line.model) };
}

const withCommand = (content: UserContent, command: string): UserContent => [...(typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content), { type: 'text', text: command }];

export function requestContent(request: ChatRequest, skills: SkillNames = NO_SKILLS): UserContent {
  const content = userContent(request.messages.map((m) => chatMessageText(m.from, m.prompt, m.files, m.missing)).join('\n\n'), request.messages.flatMap((m) => m.files));
  const last = request.messages.at(-1);
  const call = last === undefined ? null : skillCallOf(last.prompt, skills);
  return call === null ? content : withCommand(content, skillCommandText(call));
}

export async function turnContent(request: ChatRequest, skills: SkillNames, load: SkillLoader): Promise<UserContent> {
  const content = requestContent(request, skills);
  const last = request.messages.at(-1);
  const call = last === undefined ? null : orgSkillCallOf(last.prompt, skills);
  const loaded = call === null ? null : await load(call.name, call.args);
  return call === null || loaded === null ? content : withCommand(content, skillLoadText(call.name, loaded));
}

export function turnOf(line: Record<string, unknown> | null): TurnRequest | null {
  const request = requestOf(line);
  return request === null || request.id === null ? null : { ...request, id: request.id };
}
