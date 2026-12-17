import { chatEventOf, chatFileOf, chatPartOf, chatReplyOf, chatSentModelOf, type ChatEvent, type ChatFile, type ChatPart, type ChatReply, type SentModel } from '@metro-labs/core/chat';
import { chatMentionsOf, type ChatMention } from '@metro-labs/core/chat-mentions';
import { chatTagsOf, type ChatTags } from '@metro-labs/core/chat-tags';
import { builtInDaemon } from '../auth/daemon.js';
import { filled, isRecord, str } from '../read.js';
import { call, JSON_HEADERS } from './client.js';

export type ChatShared = 'private' | 'organization';

export type ChatActivity = 'working' | 'unread' | null;

export interface Chat {
  id: string;
  agent: string;
  title: string;
  createdBy: string;
  shared: ChatShared;
  members: string[];
  pinned: boolean;
  manage: boolean;
  activity: ChatActivity;
  tags: ChatTags;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  id: string;
  seq: number;
  role: 'user' | 'assistant' | 'event';
  author: string | null;
  replyTo: string | null;
  answeredBy: string | null;
  at: number;
  text: string | null;
  files: ChatFile[];
  model: SentModel | null;
  mentions?: ChatMention[];
  aside?: boolean;
  reply: ChatReply | null;
  event: ChatEvent | null;
}

export type ChatFileInput = Pick<ChatFile, 'name' | 'type' | 'size'>;

export interface ChatPerson {
  id: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

export interface WorkerSpend {
  id: string;
  parent: string | null;
  micros: number;
}

export interface ChatSpend {
  micros: number;
  workers: WorkerSpend[];
}

export interface ChatModelUse {
  worker: string | null;
  parent: string | null;
  provider: string | null;
  model: string;
  calls: number;
  tokens: number;
  micros: number;
}

export interface ChatPlace {
  message: string;
  part: number;
}

function placeOf(body: unknown): ChatPlace | null {
  const place: unknown = isRecord(body) ? body.place : null;
  return isRecord(place) && typeof place.message === 'string' && typeof place.part === 'number' ? { message: place.message, part: place.part } : null;
}

export interface ChatPage {
  chat: Chat;
  messages: ChatMessage[];
  people: ChatPerson[];
  ticket: string;
  rev: string | null;
  spend: ChatSpend | null;
  models: ChatModelUse[];
  place: ChatPlace | null;
}

const microsOf = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

function toWorkerSpend(value: unknown): WorkerSpend | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  return { id: value.id, parent: typeof value.parent === 'string' ? value.parent : null, micros: microsOf(value.micros) };
}

function toChatSpend(value: unknown): ChatSpend | null {
  if (!isRecord(value) || microsOf(value.micros) === 0) return null;
  const workers = Array.isArray(value.workers) ? value.workers.map(toWorkerSpend).filter((one): one is WorkerSpend => one !== null) : [];
  return { micros: microsOf(value.micros), workers };
}

const MODEL_USES_MAX = 500;

function toModelUse(value: unknown): ChatModelUse | null {
  if (!isRecord(value) || typeof value.model !== 'string' || value.model === '') return null;
  return { worker: filled(value.worker), parent: filled(value.parent), provider: filled(value.provider), model: value.model, calls: microsOf(value.calls), tokens: microsOf(value.tokens), micros: microsOf(value.micros) };
}

const toModelUses = (value: unknown): ChatModelUse[] =>
  (Array.isArray(value) ? value.slice(0, MODEL_USES_MAX) : []).map(toModelUse).filter((one): one is ChatModelUse => one !== null);

interface SentMessage {
  message: ChatMessage;
  ticket: string;
  context: string | null;
}

const chatsUrl = (): string => `${builtInDaemon()}/api/chats`;
const unexpected = (): Error => new Error('metro.box returned an unexpected answer.');

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const filesOf = (value: unknown): ChatFile[] => (Array.isArray(value) ? value.map(chatFileOf).filter((f): f is ChatFile => f !== null) : []);
const fileInputs = (files: readonly ChatFileInput[]): { files?: ChatFileInput[] } => (files.length === 0 ? {} : { files: files.map(({ name, type, size }) => ({ name, type, size })) });

export function toChat(value: unknown): Chat {
  if (!isRecord(value) || typeof value.id !== 'string') throw unexpected();
  return {
    id: value.id,
    agent: str(value.agent),
    title: str(value.title),
    createdBy: str(value.createdBy),
    shared: value.shared === 'organization' ? 'organization' : 'private',
    members: strings(value.members),
    pinned: value.pinned === true,
    manage: value.manage === true,
    activity: value.activity === 'working' || value.activity === 'unread' ? value.activity : null,
    tags: chatTagsOf(value.tags),
    createdAt: num(value.createdAt),
    updatedAt: num(value.updatedAt),
  };
}

const UNREADABLE_REPLY: ChatReply = { parts: [], state: 'error', error: 'This reply could not be read.' };

type MessageBody = Pick<ChatMessage, 'answeredBy' | 'text' | 'files' | 'model' | 'mentions' | 'aside' | 'reply' | 'event'>;

function bodyOf(role: ChatMessage['role'], value: Record<string, unknown>): MessageBody {
  const none = { answeredBy: null, text: null, files: [], model: null, reply: null, event: null };
  if (role === 'assistant') return { ...none, reply: chatReplyOf(value.reply) ?? UNREADABLE_REPLY };
  if (role === 'event') return { ...none, event: chatEventOf(value.event) };
  const aside = value.aside === true;
  const answeredBy = aside ? null : filled(value.answeredBy);
  return { ...none, answeredBy, text: typeof value.text === 'string' ? value.text : null, files: filesOf(value.files), model: chatSentModelOf(value.model), mentions: chatMentionsOf(value.mentions), aside };
}

export function toChatMessage(value: unknown): ChatMessage {
  if (!isRecord(value) || typeof value.id !== 'string') throw unexpected();
  const role = value.role === 'assistant' || value.role === 'event' ? value.role : 'user';
  return { id: value.id, seq: num(value.seq), role, author: filled(value.author), replyTo: filled(value.replyTo), at: num(value.at), ...bodyOf(role, value) };
}

const toPerson = (value: unknown): ChatPerson | null =>
  isRecord(value) && typeof value.id === 'string' ? { id: value.id, name: filled(value.name), email: filled(value.email), picture: filled(value.picture) } : null;

const ticketOf = (body: unknown): string => {
  if (!isRecord(body) || typeof body.ticket !== 'string') throw unexpected();
  return body.ticket;
};

const contextOf = (body: unknown): string | null => (isRecord(body) && typeof body.context === 'string' ? body.context : null);

export async function fetchChats(): Promise<Chat[]> {
  const body = await call({ method: 'GET', base: chatsUrl() });
  if (!isRecord(body) || !Array.isArray(body.chats)) throw unexpected();
  return body.chats.map(toChat);
}

const modelInput = (model: SentModel | null): { model?: SentModel } => (model === null ? {} : { model });

export interface StartInput {
  agent: string;
  text: string;
  members?: readonly string[];
  files?: readonly ChatFileInput[];
  model?: SentModel | null;
  project?: string | null;
}

export async function startChat({ agent, text, members = [], files = [], model = null, project = null }: StartInput): Promise<SentMessage & { chat: Chat }> {
  const body = await call({ method: 'POST', base: chatsUrl(), headers: JSON_HEADERS, body: JSON.stringify({ agent, text, ...(members.length === 0 ? {} : { members }), ...fileInputs(files), ...modelInput(model), ...(project === null ? {} : { project }) }) });
  if (!isRecord(body)) throw unexpected();
  return { chat: toChat(body.chat), message: toChatMessage(body.message), ticket: ticketOf(body), context: null };
}

const REV = /^[A-Za-z0-9_-]{43}$/;

const revOf = (value: unknown): string | null => (typeof value === 'string' && REV.test(value) ? value : null);

function toChatPage(body: unknown): ChatPage {
  if (!isRecord(body) || !Array.isArray(body.messages) || !Array.isArray(body.people)) throw unexpected();
  return {
    chat: toChat(body.chat),
    messages: body.messages.map(toChatMessage),
    people: body.people.map(toPerson).filter((p): p is ChatPerson => p !== null),
    ticket: ticketOf(body),
    rev: revOf(body.rev),
    spend: toChatSpend(body.spend),
    models: toModelUses(body.models),
    place: placeOf(body),
  };
}

const readQuery = (seen: boolean, rev: string | null): string => `?events=1${seen ? '' : '&seen=0'}${rev === null ? '' : `&known=${rev}`}`;

const nothingNew = (body: unknown): boolean => isRecord(body) && body.same === true;

export async function fetchChat(id: string, seen = true, known?: ChatPage): Promise<ChatPage> {
  const body = await call({ method: 'GET', base: `${chatsUrl()}/${id}${readQuery(seen, known?.rev ?? null)}` });
  return known !== undefined && nothingNew(body) ? { ...known, ticket: ticketOf(body), place: placeOf(body) } : toChatPage(body);
}

export async function saveChatPlace(id: string, place: ChatPlace | null): Promise<void> {
  await call({ method: 'PUT', base: `${chatsUrl()}/${id}/place`, headers: JSON_HEADERS, body: JSON.stringify(place ?? { message: null }) });
}

interface ChatChange {
  title?: string;
  shared?: ChatShared;
  members?: string[];
}

export async function changeChat(id: string, change: ChatChange): Promise<Chat> {
  const body = await call({ method: 'PATCH', base: `${chatsUrl()}/${id}`, headers: JSON_HEADERS, body: JSON.stringify(change) });
  return toChat(isRecord(body) ? body.chat : null);
}

export async function deleteChat(id: string): Promise<void> {
  await call({ method: 'DELETE', base: `${chatsUrl()}/${id}` });
}

export async function pinChat(id: string, pinned: boolean): Promise<void> {
  await call({ method: pinned ? 'PUT' : 'DELETE', base: `${chatsUrl()}/${id}/pin` });
}

export async function orderPinnedChats(ids: readonly string[]): Promise<void> {
  await call({ method: 'PUT', base: `${chatsUrl()}/pins`, headers: JSON_HEADERS, body: JSON.stringify({ chats: ids }) });
}

export async function postChatMessage(id: string, text: string, files: readonly ChatFileInput[] = [], model: SentModel | null = null): Promise<SentMessage> {
  const body = await call({ method: 'POST', base: `${chatsUrl()}/${id}/messages`, headers: JSON_HEADERS, body: JSON.stringify({ text, ...fileInputs(files), ...modelInput(model) }) });
  if (!isRecord(body)) throw unexpected();
  return { message: toChatMessage(body.message), ticket: ticketOf(body), context: contextOf(body) };
}

export async function retrySend(id: string, message: string): Promise<{ ticket: string; context: string | null }> {
  const body = await call({ method: 'POST', base: `${chatsUrl()}/${id}/messages/${message}/ticket` });
  return { ticket: ticketOf(body), context: contextOf(body) };
}

export const retryTicket = async (id: string, message: string): Promise<string> => (await retrySend(id, message)).ticket;

export async function viewTicket(id: string): Promise<string> {
  return ticketOf(await call({ method: 'POST', base: `${chatsUrl()}/${id}/ticket` }));
}

export async function fetchWorkerParts(chat: string, worker: string): Promise<ChatPart[]> {
  const body = await call({ method: 'GET', base: `${chatsUrl()}/${chat}/workers/${encodeURIComponent(worker)}` });
  if (!isRecord(body) || !Array.isArray(body.parts)) throw unexpected();
  return body.parts.map(chatPartOf).filter((p): p is ChatPart => p !== null);
}

export const personName = (person: ChatPerson | undefined): string => person?.name ?? person?.email ?? 'A member';
