import { CHAT_QUEUE_MAX, chatModelOf, isChatEffort, turnStreamOf, type ChatEffort, type ChatModel, type ChatSender } from '@metro-labs/core/chat';
import { chatAsidesOf, type ChatAside } from '@metro-labs/core/chat-mentions';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { asideText, chatMessageText, skillLoadText } from './channel-text.js';
import { earlierOf, historyText, missedText, type Earlier } from './chat-history.js';
import { missingFilesOf, turnFilesOf, userContent, userContentWith, type ImageReader, type MissingFile, type TurnFile, type UserContent } from './chat-files.js';
import type { SkillLoader } from './chat-skill-load.js';
import { skillCallOf } from './chat-skills.js';

interface ChatInput {
  prompt: string;
  from: ChatSender | null;
  files: TurnFile[];
  missing: MissingFile[];
  asides: ChatAside[];
}

export interface ChatRequest {
  id: string | null;
  chat: string | null;
  messages: ChatInput[];
  resume: string | null;
  effort: ChatEffort | null;
  model: ChatModel | null;
  stream?: string;
  history?: Earlier;
  missed?: Earlier;
  ephemeral?: boolean;
  quiet?: boolean;
}

export type TurnRequest = ChatRequest & { id: string };

const TURN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const SENDER_MAX = 254;

const short = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' && value.length <= SENDER_MAX ? value : null);

function senderOf(value: unknown): ChatSender | null {
  const name = isRecord(value) ? short(value.name) : null;
  if (name === null || !isRecord(value)) return null;
  if (value.guest === true) return { name, email: short(value.email), guest: true };
  return { name, email: short(value.email), ...(value.admin === true ? { admin: true } : {}) };
}

function inputOf(raw: unknown): ChatInput | null {
  if (!isRecord(raw) || typeof raw.prompt !== 'string') return null;
  const files = turnFilesOf(raw.files);
  const missing = missingFilesOf(raw.missing);
  if (raw.prompt.trim() === '' && files.length === 0 && missing.length === 0) return null;
  return { prompt: raw.prompt, from: senderOf(raw.from), files, missing, asides: chatAsidesOf(raw.asides) };
}

const inputsOf = (line: Record<string, unknown>): ChatInput[] =>
  (Array.isArray(line.messages) ? line.messages.slice(0, CHAT_QUEUE_MAX) : [line]).map(inputOf).filter((input): input is ChatInput => input !== null);

function extrasOf(line: Record<string, unknown>): Pick<ChatRequest, 'stream' | 'history' | 'missed' | 'ephemeral' | 'quiet'> {
  const stream = turnStreamOf(line.stream);
  const history = earlierOf(line.history, line.older);
  const missed = earlierOf(line.missed, line.missedOlder);
  return { ...(stream === null ? {} : { stream }), ...(history === null ? {} : { history }), ...(missed === null ? {} : { missed }), ...(line.ephemeral === true ? { ephemeral: true } : {}), ...(line.quiet === true ? { quiet: true } : {}) };
}

export function requestOf(line: Record<string, unknown> | null): ChatRequest | null {
  if (line?.t !== 'turn') return null;
  const messages = inputsOf(line);
  if (messages.length === 0) return null;
  const id = typeof line.id === 'string' && TURN_ID_RE.test(line.id) ? line.id : null;
  const resume = typeof line.resume === 'string' && line.resume !== '' ? line.resume : null;
  return { id, chat: parseId(line.chat), messages, resume, effort: isChatEffort(line.effort) ? line.effort : null, model: chatModelOf(line.model), ...extrasOf(line) };
}

const withCommand = (content: UserContent, command: string): UserContent => [...(typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content), { type: 'text', text: command }];

const messageText = (m: ChatInput): string[] => [...m.asides.map(asideText), chatMessageText(m.from, m.prompt, m.files, m.missing)];

const requestText = (request: ChatRequest): string => [historyText(request.history), missedText(request.missed), ...request.messages.flatMap(messageText)].filter((text): text is string => text !== null).join('\n\n');

export function settled(request: ChatRequest, resumed: boolean): ChatRequest {
  const { history, missed, ...rest } = request;
  if (resumed) return missed === undefined ? rest : { ...rest, missed };
  return history === undefined ? rest : { ...rest, history };
}

export const requestContent = (request: ChatRequest): UserContent => userContent(requestText(request), request.messages.flatMap((m) => m.files));

export async function turnContent(request: ChatRequest, load: SkillLoader, images: ImageReader | null = null): Promise<UserContent> {
  const content = images === null ? requestContent(request) : await userContentWith(requestText(request), request.messages.flatMap((m) => m.files), images);
  const last = request.messages.at(-1);
  const call = last === undefined ? null : skillCallOf(last.prompt);
  const loaded = call === null ? null : await load(call.name, call.args);
  return call === null || loaded === null ? content : withCommand(content, skillLoadText(call.name, loaded));
}

export function turnOf(line: Record<string, unknown> | null): TurnRequest | null {
  const request = requestOf(line);
  return request === null || request.id === null ? null : { ...request, id: request.id };
}

export function dropPending(pending: TurnRequest[], id: string): boolean {
  const at = pending.findIndex((request) => request.id === id);
  return at >= 0 && pending.splice(at, 1).length > 0;
}
