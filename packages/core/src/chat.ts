import { chatImageFactsOf, withoutPreview, type ChatImageFacts } from './chat-image.js';
import { isJoinedNotice, type TextPart } from './chat-text-part.js';
import { isRecord } from './is-record.js';
import { isBrowserTool } from './browser.js';
import { askedFieldsOf, reasonOf, type AskReason, type ChatAnswers, type ChatQuestion } from './chat-question.js';
import { chatAgentsEventOf, type ChatAgentsEvent } from './chat-agents.js';
import { chatWroteOf, type ChatWroteEvent } from './chat-links.js';
import { chatTagsEventOf, type ChatTagsEvent } from './chat-tags.js';

export const CHAT_TEXT_MAX = 20_000;
export const CHAT_TITLE_MAX = 80;
export const CHAT_PARTS_MAX = 300;
export const PART_TEXT_MAX = 100_000;
export const TOOL_TEXT_MAX = 4_000;
export const CHAT_ERROR_MAX = 500;
export const STEP_TEXT_MAX = 200;
export const CHAT_FILE_MAX = 64 * 1024 * 1024;
export const CHAT_FILES_MAX = 5;
export const CHAT_QUEUE_MAX = 20;
export const FILE_NAME_MAX = 120;
export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export type ApprovalState = 'waiting' | 'allowed' | 'denied';

export type ReplyState = 'done' | 'error' | 'stopped';

export interface ChatSender {
  name: string;
  email: string | null;
  admin?: boolean;
  guest?: boolean;
}

export interface ToolPart {
  type: 'tool';
  id: string;
  name: string;
  input: string;
  result: string | null;
  ok: boolean | null;
  steps?: number;
  now?: string;
  thought?: string;
  worker?: string;
  tokens?: number;
  under?: Record<string, number>;
  since?: number;
}

export interface ApprovalPart extends AskReason {
  type: 'approval';
  id: string;
  tool: string;
  input: string;
  state: ApprovalState;
  questions?: ChatQuestion[];
  answers?: ChatAnswers;
}

export interface ChatFile extends ChatImageFacts {
  id: string;
  name: string;
  type: string;
  size: number;
}

export interface FilePart {
  type: 'file';
  file: ChatFile;
}

export type ChatPart = TextPart | ToolPart | ApprovalPart | FilePart;

export interface ChatReply {
  parts: ChatPart[];
  state: ReplyState;
  error: string | null;
  ms?: number;
  tokens?: number;
}

export type TurnEvent =
  | { t: 'part'; n: number; part: ChatPart }
  | { t: 'delta'; n: number; d: string }
  | { t: 'done'; state: ReplyState; error: string | null; tokens?: number };

const REPLY_STATES: ReadonlySet<string> = new Set(['done', 'error', 'stopped']);
const APPROVAL_STATES: ReadonlySet<string> = new Set(['waiting', 'allowed', 'denied']);
const NAME_RE = /^[A-Za-z0-9_:.-]{1,128}$/;
const NAME_MAX = 128;

export const WORKER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const CHAT_MCP_HEADER = 'x-metro-chat';
export const EPHEMERAL_MCP_HEADER = 'x-metro-ephemeral';
export const COMPUTER_MCP_HEADER = 'x-metro-computer';
export const TURN_STREAM_HEADER = 'x-metro-turn-stream';
export const turnStreamOf = (raw: unknown): string | null => (typeof raw === 'string' && /^[A-Za-z0-9_-]{11}$/.test(raw) ? raw : null);
export const CHAT_EFFORT_HEADER = 'x-metro-effort';
export const CHAT_EFFORTS = ['low', 'medium', 'high', 'max'] as const;
export type ChatEffort = (typeof CHAT_EFFORTS)[number] | 'persistent';
export const supportsPersistent = (model: string | null): boolean => model === 'gpt-6.3-astra';
export const isChatEffort = (value: unknown): value is ChatEffort => value === 'persistent' || (typeof value === 'string' && (CHAT_EFFORTS as readonly string[]).includes(value));
export const CHAT_MODEL_HEADER = 'x-metro-model';
const CHAT_MODEL_NAME_MAX = 128;

function modelNameOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name === '' || name.length > CHAT_MODEL_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(name) ? null : name;
}

export interface SentModel {
  id: string;
  name: string;
  provider?: string;
  connection?: string;
}
export const CHAT_USERS_HEADER = 'x-metro-chat-users';
const SHORT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MODEL_ID_RE = /^[\x21-\x7e]{1,256}$/;

export interface ChatModel {
  connection: string;
  model: string;
}

const modelPick = (connection: unknown, model: unknown): ChatModel | null =>
  typeof connection === 'string' && typeof model === 'string' && SHORT_ID_RE.test(connection) && MODEL_ID_RE.test(model) ? { connection, model } : null;

export const chatModelOf = (raw: unknown): ChatModel | null => (isRecord(raw) ? modelPick(raw.connection, raw.model) : null);

export const FAVORITE_MODELS_MAX = 50;

export const sameChatModel = (a: ChatModel, b: ChatModel): boolean => a.connection === b.connection && a.model === b.model;

export function favoriteModelsOf(raw: unknown): ChatModel[] {
  const models = Array.isArray(raw) ? raw.map(chatModelOf).filter((model): model is ChatModel => model !== null) : [];
  return models.filter((model, at) => models.findIndex((other) => sameChatModel(other, model)) === at).slice(0, FAVORITE_MODELS_MAX);
}

export const inFavoriteOrder = (favorites: readonly ChatModel[], order: readonly ChatModel[]): ChatModel[] => [
  ...order.filter((model) => favorites.some((one) => sameChatModel(one, model))),
  ...favorites.filter((model) => !order.some((one) => sameChatModel(one, model))),
];

const PROVIDER_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

const sentProvider = (raw: unknown): { provider?: string } => (typeof raw === 'string' && PROVIDER_ID_RE.test(raw) ? { provider: raw } : {});

const sentConnection = (raw: unknown): { connection?: string } => (typeof raw === 'string' && SHORT_ID_RE.test(raw) ? { connection: raw } : {});

export function chatSentModelOf(raw: unknown): SentModel | null {
  const name = isRecord(raw) ? modelNameOf(raw.name) : null;
  return isRecord(raw) && name !== null && typeof raw.id === 'string' && MODEL_ID_RE.test(raw.id) ? { id: raw.id, name, ...sentProvider(raw.provider), ...sentConnection(raw.connection) } : null;
}

export const chatModelText = (pick: ChatModel): string => `${pick.connection}/${pick.model}`;

export function chatModelFromText(text: string): ChatModel | null {
  const cut = text.indexOf('/');
  return cut < 0 ? null : modelPick(text.slice(0, cut), text.slice(cut + 1));
}

export const chatName = (raw: string): string => raw.replace(/[^A-Za-z0-9_:.-]/g, '_').slice(0, NAME_MAX) || '_';

export const chatLine = (value: unknown): string => `${JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}\n`;

export const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

export function chatTitleOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return clip(line === '' ? 'New chat' : line, CHAT_TITLE_MAX);
}

const str = (value: unknown, max: number): string | null => (typeof value === 'string' ? clip(value, max) : null);
const matching = (value: unknown, re: RegExp): string | null => (typeof value === 'string' && re.test(value) ? value : null);

function textPartOf(raw: Record<string, unknown>): TextPart | null {
  const text = str(raw.text, PART_TEXT_MAX);
  return text === null ? null : { type: 'text', text, ...(raw.note === true ? { note: true as const } : {}), ...(raw.notice === true ? { notice: true as const } : {}) };
}

export const TOKENS_MAX = 1_000_000_000_000;

export const tokensOf = (raw: unknown): { tokens: number } | Record<string, never> => (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= TOKENS_MAX ? { tokens: raw } : {});

export const UNDER_MAX = 200;

export function underOf(raw: unknown): { under: Record<string, number> } | Record<string, never> {
  if (!isRecord(raw)) return {};
  const kept = Object.entries(raw).filter(([id, count]) => NAME_RE.test(id) && 'tokens' in tokensOf(count)).slice(0, UNDER_MAX);
  return kept.length === 0 ? {} : { under: Object.fromEntries(kept.map(([id, count]) => [id, Number(count)])) };
}

export const thoughtOf = (raw: unknown): { thought: string } | Record<string, never> => (typeof raw === 'string' && raw.trim() !== '' ? { thought: clip(raw, STEP_TEXT_MAX) } : {});

function progressOf(raw: Record<string, unknown>): Pick<ToolPart, 'steps' | 'now' | 'thought' | 'tokens' | 'under'> {
  const steps = typeof raw.steps === 'number' && Number.isInteger(raw.steps) && raw.steps > 0 && raw.steps <= 100_000 ? raw.steps : undefined;
  const now = str(raw.now, STEP_TEXT_MAX) ?? undefined;
  return { ...(steps === undefined ? {} : { steps }), ...(now === undefined || now === '' ? {} : { now }), ...thoughtOf(raw.thought), ...tokensOf(raw.tokens), ...underOf(raw.under) };
}
const startOf = (raw: unknown): Pick<ToolPart, 'since'> => (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? { since: raw } : {});
function toolPartOf(raw: Record<string, unknown>): ToolPart | null {
  const id = matching(raw.id, NAME_RE);
  const name = matching(raw.name, NAME_RE);
  if (id === null || name === null) return null;
  const ok = typeof raw.ok === 'boolean' ? raw.ok : null;
  if (isBrowserTool(name)) return { type: 'tool', id, name, input: '', result: null, ok };
  const result = str(raw.result, TOOL_TEXT_MAX);
  const input = name === 'mcp__metro__generate_video' ? JSON.stringify({ video_request: /Video request: ([a-zA-Z0-9_-]{43})/.exec(result ?? '')?.[1] }) : str(raw.input, TOOL_TEXT_MAX) ?? '';
  const worker = matching(raw.worker, WORKER_ID_RE);
  return { type: 'tool', id, name, input, result, ok, ...progressOf(raw), ...(worker === null ? {} : { worker }), ...startOf(raw.since) };
}

function approvalPartOf(raw: Record<string, unknown>): ApprovalPart | null {
  const id = matching(raw.id, NAME_RE);
  const tool = matching(raw.tool, NAME_RE);
  const state = typeof raw.state === 'string' && APPROVAL_STATES.has(raw.state) ? (raw.state as ApprovalState) : null;
  if (id === null || tool === null || state === null) return null;
  if (isBrowserTool(tool)) return { type: 'approval', id, tool, input: '', state };
  return { type: 'approval', id, tool, input: tool === 'mcp__metro__generate_video' ? '' : str(raw.input, TOOL_TEXT_MAX) ?? '', ...reasonOf(tool, raw.reason), state, ...askedFieldsOf(raw) };
}

const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,99}$/;

export function fileNameOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = Array.from(value.replace(/[\p{Cc}\p{Cf}\u2028\u2029/\\]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, FILE_NAME_MAX).join('').trim();
  return name === '' || /^\.+$/.test(name) ? null : name;
}

export const fileTypeOf = (value: unknown): string => (typeof value === 'string' && MIME_RE.test(value.toLowerCase()) ? value.toLowerCase() : 'application/octet-stream');

const fileSizeOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= CHAT_FILE_MAX ? value : null);

export const partWithoutPreview = (part: ChatPart): ChatPart => (part.type === 'file' ? { ...part, file: withoutPreview(part.file) } : part);

export function chatFileOf(raw: unknown): ChatFile | null {
  if (!isRecord(raw)) return null;
  const id = matching(raw.id, SHORT_ID_RE);
  const name = fileNameOf(raw.name);
  const size = fileSizeOf(raw.size);
  if (id === null || name === null || size === null) return null;
  return { id, name, type: fileTypeOf(raw.type), size, ...chatImageFactsOf(raw) };
}

export function chatFilesOf(raw: unknown): ChatFile[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > CHAT_FILES_MAX) return null;
  const files = raw.map(chatFileOf);
  return files.every((file): file is ChatFile => file !== null) ? files : null;
}

function filePartOf(raw: Record<string, unknown>): FilePart | null {
  const file = chatFileOf(raw.file);
  return file === null ? null : { type: 'file', file };
}

export function chatPartOf(raw: unknown): ChatPart | null {
  if (!isRecord(raw)) return null;
  if (raw.type === 'text') return textPartOf(raw);
  if (raw.type === 'file') return filePartOf(raw);
  if (raw.type === 'tool') return toolPartOf(raw);
  return raw.type === 'approval' ? approvalPartOf(raw) : null;
}

export const replyStateOf = (value: unknown): ReplyState | null =>
  typeof value === 'string' && REPLY_STATES.has(value) ? (value as ReplyState) : null;

export function chatReplyOf(raw: unknown): ChatReply | null {
  if (!isRecord(raw) || !Array.isArray(raw.parts) || raw.parts.length > CHAT_PARTS_MAX) return null;
  const state = replyStateOf(raw.state);
  const parts = raw.parts.map(chatPartOf);
  if (state === null || parts.some((part) => part === null)) return null;
  const ms = typeof raw.ms === 'number' && Number.isInteger(raw.ms) && raw.ms >= 0 ? { ms: raw.ms } : {};
  return { parts: parts.filter((part): part is ChatPart => part !== null && !isJoinedNotice(part)), state, error: str(raw.error, CHAT_ERROR_MAX), ...ms, ...tokensOf(raw.tokens) };
}

function withDelta(part: ChatPart | undefined, d: string): ChatPart | null {
  if (part?.type !== 'text') return null;
  return { ...part, text: clip(part.text + d, PART_TEXT_MAX) };
}

export function applyTurnEvent(parts: readonly ChatPart[], event: TurnEvent): ChatPart[] {
  if (event.t === 'done' || event.n < 0 || event.n > parts.length || event.n >= CHAT_PARTS_MAX) return [...parts];
  const next = event.t === 'part' ? event.part : withDelta(parts[event.n], event.d);
  if (next === null) return [...parts];
  const copy = [...parts];
  copy[event.n] = next;
  return copy;
}

const PLACEHOLDER: ChatPart = { type: 'text', text: '' };

const partEventOf = (raw: Record<string, unknown>, n: number): TurnEvent => ({ t: 'part', n, part: chatPartOf(raw.part) ?? PLACEHOLDER });

function doneEventOf(raw: Record<string, unknown>): TurnEvent | null {
  const state = replyStateOf(raw.state);
  return state === null ? null : { t: 'done', state, error: str(raw.error, CHAT_ERROR_MAX), ...tokensOf(raw.tokens) };
}

export function turnEventOf(raw: unknown): TurnEvent | null {
  if (!isRecord(raw)) return null;
  if (raw.t === 'done') return doneEventOf(raw);
  const n = typeof raw.n === 'number' && Number.isInteger(raw.n) && raw.n >= 0 ? raw.n : null;
  if (n === null) return null;
  if (raw.t === 'part') return partEventOf(raw, n);
  return raw.t === 'delta' && typeof raw.d === 'string' ? { t: 'delta', n, d: clip(raw.d, PART_TEXT_MAX) } : null;
}

const REPLY_BYTES_MAX = 400_000;

const replySize = (reply: ChatReply): number => new TextEncoder().encode(JSON.stringify(reply)).length;

function shrinkTools(parts: ChatPart[], max: number): ChatPart[] {
  return parts.map((part) => {
    if (part.type === 'text' || part.type === 'file') return part;
    if (part.type === 'approval') return { ...part, input: clip(part.input, max) };
    return { ...part, input: clip(part.input, max), result: part.result === null ? null : clip(part.result, max) };
  });
}

export function fitReply(reply: ChatReply, max = REPLY_BYTES_MAX): ChatReply {
  if (replySize(reply) <= max) return reply;
  let fitted: ChatReply = { ...reply, parts: reply.parts.map(partWithoutPreview) };
  for (const limit of [1_000, 200]) {
    if (replySize(fitted) <= max) return fitted;
    fitted = { ...fitted, parts: shrinkTools(fitted.parts, limit) };
  }
  while (replySize(fitted) > max && fitted.parts.length > 1) fitted = { ...fitted, parts: fitted.parts.slice(1) };
  if (replySize(fitted) <= max) return fitted;
  return { ...fitted, parts: fitted.parts.map((part) => (part.type === 'text' ? { ...part, text: clip(part.text, max / 8) } : part)) };
}

export type ChatEvent =
  | { kind: 'renamed'; title: string }
  | { kind: 'members'; added: string[]; removed: string[] }
  | { kind: 'shared'; shared: 'private' | 'organization'; access?: 'read' }
  | { kind: 'public'; on: boolean }
  | { kind: 'access'; readers: string[]; writers: string[] }
  | { kind: 'roles'; readers: string[]; writers: string[]; removed: string[] }
  | ChatTagsEvent | ChatWroteEvent | ChatAgentsEvent;

const EVENT_PEOPLE_MAX = 50;
const USER_ID_MAX = 100;

function peopleIn(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > EVENT_PEOPLE_MAX) return null;
  const ids = raw.filter((id): id is string => typeof id === 'string' && id !== '' && id.length <= USER_ID_MAX);
  return ids.length === raw.length ? ids : null;
}

function renamedOf(raw: Record<string, unknown>): ChatEvent | null {
  if (typeof raw.title !== 'string') return null;
  const title = raw.title.replace(/\s+/g, ' ').trim();
  return title === '' || title.length > CHAT_TITLE_MAX ? null : { kind: 'renamed', title };
}

function membersOf(raw: Record<string, unknown>): ChatEvent | null {
  const added = peopleIn(raw.added);
  const removed = peopleIn(raw.removed);
  if (added === null || removed === null || added.length + removed.length === 0) return null;
  return { kind: 'members', added, removed };
}

function accessOf(raw: Record<string, unknown>): ChatEvent | null {
  const readers = peopleIn(raw.readers);
  const writers = peopleIn(raw.writers);
  if (readers === null || writers === null || readers.length + writers.length === 0) return null;
  return { kind: 'access', readers, writers };
}

function rolesOf(raw: Record<string, unknown>): ChatEvent | null {
  const readers = peopleIn(raw.readers);
  const writers = peopleIn(raw.writers);
  const removed = peopleIn(raw.removed);
  if (readers === null || writers === null || removed === null || readers.length + writers.length + removed.length === 0) return null;
  return { kind: 'roles', readers, writers, removed };
}

function sharedOf(raw: Record<string, unknown>): ChatEvent | null {
  if (raw.shared === 'private') return { kind: 'shared', shared: 'private' };
  if (raw.shared !== 'organization') return null;
  return { kind: 'shared', shared: 'organization', ...(raw.access === 'read' ? { access: 'read' as const } : {}) };
}

function sharingOf(raw: Record<string, unknown>): ChatEvent | null {
  if (raw.kind === 'shared') return sharedOf(raw);
  if (raw.kind === 'public' && typeof raw.on === 'boolean') return { kind: 'public', on: raw.on };
  if (raw.kind === 'roles') return rolesOf(raw);
  return raw.kind === 'access' ? accessOf(raw) : (chatWroteOf(raw) ?? chatAgentsEventOf(raw));
}

export function chatEventOf(raw: unknown): ChatEvent | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'renamed') return renamedOf(raw);
  if (raw.kind === 'members') return membersOf(raw);
  if (raw.kind === 'tags') return chatTagsEventOf(raw);
  return sharingOf(raw);
}
