import { chatEventOf, chatFileOf, chatPartOf, chatReplyOf, chatSentModelOf, type ChatEvent, type ChatFile, type ChatPart, type ChatReply, type SentModel } from '@metro-labs/core/chat';
import { chatLinkOf } from '@metro-labs/core/chat-links';
import { chatMentionsOf, type ChatMention } from '@metro-labs/core/chat-mentions';
import { chatLastMessageOf, type ChatLastMessage } from '@metro-labs/core/chat-preview';
import { mergeChatMessages } from '@metro-labs/core/chat-read';
import { chatTagsOf, type ChatTags } from '@metro-labs/core/chat-tags';
import { builtInDaemon } from '../auth/daemon.js';
import { filled, isRecord, str, strings } from '../read.js';
import { agentsOf, channelLinks, sendsOf, toChannel, type AgentSend, type Channel, type ChannelLinks } from './chat-channel.js';
import { toReplyModels, type ReplyModels } from './chat-reply-models.js';
import { accessOf, guestsOf, roleSeatsOf, type ChatAccess, type ChatGuest, type ChatRoleSeat } from './chat-seats.js';
import { toChatSpend, toModelUses, type ChatModelUse, type ChatSpend } from './chat-spend.js';
import { call, callOpen, JSON_HEADERS } from './client.js';

export type { ChatAccess, ChatGuest, ChatRoleSeat } from './chat-seats.js';
export type { ChatModelUse, ChatSpend } from './chat-spend.js';

export type ChatShared = 'private' | 'organization';

export type ChatActivity = 'working' | 'unread' | null;

export interface Chat {
  id: string;
  agent: string;
  agents: string[];
  title: string;
  createdBy: string;
  shared: ChatShared;
  orgAccess: ChatAccess;
  public: boolean;
  access: ChatAccess;
  members: string[];
  readers: string[];
  roles: ChatRoleSeat[];
  roleSharing: boolean;
  guests: ChatGuest[];
  pinned: boolean;
  manage: boolean;
  share: boolean;
  activity: ChatActivity;
  tags: ChatTags;
  lastMessage?: ChatLastMessage | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage extends ChannelLinks {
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
  via?: string;
  reply: ChatReply | null;
  event: ChatEvent | null;
}

export type ChatFileInput = Pick<ChatFile, 'name' | 'type' | 'size' | 'width' | 'height'>;

export interface ChatPerson {
  id: string;
  name: string | null;
  email: string | null;
  picture: string | null;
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
  watch: string;
  rev: string | null;
  base: string | null;
  spend: ChatSpend | null;
  models: ChatModelUse[];
  replyModels: ReplyModels[];
  channel: Channel | null;
  place: ChatPlace | null;
}

interface SentMessage {
  message: ChatMessage;
  ticket: string;
  context: string | null;
  sends: AgentSend[];
}

const chatsUrl = (): string => `${builtInDaemon()}/api/chats`;
const unexpected = (): Error => new Error('metro.box returned an unexpected answer.');

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const filesOf = (value: unknown): ChatFile[] => (Array.isArray(value) ? value.map(chatFileOf).filter((f): f is ChatFile => f !== null) : []);
const fileInputs = (files: readonly ChatFileInput[]): { files?: ChatFileInput[] } => (files.length === 0 ? {} : { files: files.map(({ name, type, size, width, height }) => ({ name, type, size, width, height })) });

export function toChat(value: unknown): Chat {
  if (!isRecord(value) || typeof value.id !== 'string') throw unexpected();
  return {
    id: value.id,
    agent: str(value.agent),
    agents: agentsOf(value),
    title: str(value.title),
    createdBy: str(value.createdBy),
    shared: value.shared === 'organization' ? 'organization' : 'private',
    orgAccess: accessOf(value.orgAccess),
    public: value.public === true,
    access: accessOf(value.access),
    members: strings(value.members),
    readers: strings(value.readers),
    roles: roleSeatsOf(value.roles),
    roleSharing: Array.isArray(value.roles),
    guests: guestsOf(value.guests),
    pinned: value.pinned === true,
    manage: value.manage === true,
    share: value.share === true,
    activity: value.activity === 'working' || value.activity === 'unread' ? value.activity : null,
    tags: chatTagsOf(value.tags),
    ...(value.lastMessage === undefined ? {} : { lastMessage: chatLastMessageOf(value.lastMessage) }),
    createdAt: num(value.createdAt),
    updatedAt: num(value.updatedAt),
  };
}

const UNREADABLE_REPLY: ChatReply = { parts: [], state: 'error', error: 'This reply could not be read.' };

type MessageBody = Pick<ChatMessage, 'answeredBy' | 'text' | 'files' | 'model' | 'mentions' | 'aside' | 'via' | 'reply' | 'event'>;

function bodyOf(role: ChatMessage['role'], value: Record<string, unknown>): MessageBody {
  const none = { answeredBy: null, text: null, files: [], model: null, reply: null, event: null };
  if (role === 'assistant') return { ...none, reply: chatReplyOf(value.reply) ?? UNREADABLE_REPLY };
  if (role === 'event') return { ...none, event: chatEventOf(value.event) };
  const aside = value.aside === true;
  const via = chatLinkOf(value.via);
  return { ...none, answeredBy: aside ? null : filled(value.answeredBy), text: typeof value.text === 'string' ? value.text : null, files: filesOf(value.files), model: chatSentModelOf(value.model), mentions: chatMentionsOf(value.mentions), aside, ...(via === null ? {} : { via }) };
}

export function toChatMessage(value: unknown): ChatMessage {
  if (!isRecord(value) || typeof value.id !== 'string') throw unexpected();
  const role = value.role === 'assistant' || value.role === 'event' ? value.role : 'user';
  return { id: value.id, seq: num(value.seq), role, author: filled(value.author), replyTo: filled(value.replyTo), at: num(value.at), ...bodyOf(role, value), ...channelLinks(value) };
}

const toPerson = (value: unknown): ChatPerson | null =>
  isRecord(value) && typeof value.id === 'string' ? { id: value.id, name: filled(value.name), email: filled(value.email), picture: filled(value.picture) } : null;

const ticketOf = (body: unknown): string => {
  if (!isRecord(body) || typeof body.ticket !== 'string') throw unexpected();
  return body.ticket;
};

const tickets = (body: unknown): Pick<ChatPage, 'ticket' | 'watch'> => ({ ticket: ticketOf(body), watch: isRecord(body) && typeof body.watch === 'string' ? body.watch : '' });

const contextOf = (body: unknown): string | null => (isRecord(body) && typeof body.context === 'string' ? body.context : null);

export async function fetchChats(preview = false): Promise<Chat[]> {
  const body = await call({ method: 'GET', base: `${chatsUrl()}${preview ? '?preview=1' : ''}` });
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
  return { chat: toChat(body.chat), message: toChatMessage(body.message), ticket: ticketOf(body), context: null, sends: [] };
}

const REV = /^[A-Za-z0-9_-]{43}$/;

const revOf = (value: unknown): string | null => (typeof value === 'string' && REV.test(value) ? value : null);

const BASE = /^[0-9A-Za-z_.-]{1,1024}$/;

const baseOf = (value: unknown): string | null => (typeof value === 'string' && BASE.test(value) ? value : null);

export const peopleOf = (value: unknown): ChatPerson[] => (Array.isArray(value) ? value.map(toPerson).filter((p): p is ChatPerson => p !== null) : []);

function toChatPage(body: unknown): ChatPage {
  if (!isRecord(body) || !Array.isArray(body.messages) || !Array.isArray(body.people)) throw unexpected();
  return {
    chat: toChat(body.chat),
    messages: body.messages.map(toChatMessage),
    people: peopleOf(body.people),
    ...tickets(body),
    rev: revOf(body.rev),
    base: baseOf(body.base),
    spend: toChatSpend(body.spend),
    models: toModelUses(body.models),
    replyModels: toReplyModels(body.replyModels),
    channel: toChannel(body.channel),
    place: placeOf(body),
  };
}

const readQuery = (seen: boolean, rev: string | null, base?: string | null): string =>
  `?events=1${seen ? '' : '&seen=0'}${rev === null ? '' : `&known=${rev}`}${base === undefined ? '' : `&partial=1${base === null ? '' : `&base=${base}`}`}`;

const nothingNew = (body: unknown): boolean => isRecord(body) && body.same === true;

const kept = <K extends keyof ChatPage>(known: ChatPage, body: Record<string, unknown>, key: K, read: (value: unknown) => ChatPage[K]): ChatPage[K] => (key in body ? read(body[key]) : known[key]);

const count = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);

function mergedMessages(known: ChatPage, body: Record<string, unknown>): ChatMessage[] | null {
  const [from, after, total] = [count(body.from), count(body.after), count(body.total)];
  if (from === null || after === null || total === null || !Array.isArray(body.messages)) return null;
  return mergeChatMessages(known.messages, { from, after, total, messages: body.messages.map(toChatMessage) });
}

function mergedPage(known: ChatPage, body: Record<string, unknown>): ChatPage | null {
  const messages = mergedMessages(known, body);
  if (messages === null) return null;
  return {
    chat: toChat(body.chat),
    messages,
    people: kept(known, body, 'people', peopleOf),
    ...tickets(body),
    rev: revOf(body.rev),
    base: baseOf(body.base),
    spend: kept(known, body, 'spend', toChatSpend),
    models: kept(known, body, 'models', toModelUses),
    replyModels: kept(known, body, 'replyModels', toReplyModels),
    channel: toChannel(body.channel),
    place: placeOf(body),
  };
}

const readChat = (id: string, seen: boolean, known: ChatPage | undefined): Promise<unknown> =>
  call({ method: 'GET', base: `${chatsUrl()}/${id}${readQuery(seen, known?.rev ?? null, known?.base ?? null)}` });

export async function fetchChat(id: string, seen = true, known?: ChatPage): Promise<ChatPage> {
  const body = await readChat(id, seen, known);
  if (known !== undefined && nothingNew(body)) return { ...known, ...tickets(body), place: placeOf(body) };
  if (!isRecord(body) || body.partial !== true) return toChatPage(body);
  if (known === undefined) throw unexpected();
  return mergedPage(known, body) ?? fetchChat(id, seen);
}

export async function saveChatPlace(id: string, place: ChatPlace | null): Promise<void> {
  await call({ method: 'PUT', base: `${chatsUrl()}/${id}/place`, headers: JSON_HEADERS, body: JSON.stringify(place ?? { message: null }) });
}

export type GuestInput = Pick<ChatGuest, 'email' | 'access'>;

export interface ChatChange {
  title?: string;
  shared?: ChatShared;
  members?: string[];
  readers?: string[];
  roles?: Pick<ChatRoleSeat, 'id' | 'access'>[];
  orgAccess?: ChatAccess;
  guests?: GuestInput[];
  public?: boolean;
  agents?: string[];
  budget?: number | null;
}

export async function changeChat(id: string, change: ChatChange): Promise<Chat> {
  const body = await call({ method: 'PATCH', base: `${chatsUrl()}/${id}`, headers: JSON_HEADERS, body: JSON.stringify(change) });
  return toChat(isRecord(body) ? body.chat : null);
}

export interface SharedAgent {
  id: string;
  name: string | null;
  avatar: string | null;
  host: string | null;
}

export interface SharedChat extends ChatPage {
  viewer: 'guest' | 'public';
  organization: string | null;
  sharedAgent: SharedAgent;
}

export interface SharedChatRow {
  id: string;
  title: string;
  access: ChatAccess;
  organization: string | null;
  agent: SharedAgent;
  updatedAt: number;
}

const sharedUrl = (): string => `${builtInDaemon()}/api/shared/chats`;

const asGuest = new Set<string>();

export const chatUrl = (id: string): string => `${asGuest.has(id) ? sharedUrl() : chatsUrl()}/${id}`;

function noteGuest(id: string, guest: boolean): void {
  if (guest) asGuest.add(id);
  else asGuest.delete(id);
}

const toSharedAgent = (value: unknown): SharedAgent =>
  isRecord(value) ? { id: str(value.id), name: filled(value.name), avatar: filled(value.avatar), host: filled(value.host) } : { id: '', name: null, avatar: null, host: null };

const sharedFacts = (body: unknown): Pick<SharedChat, 'viewer' | 'organization' | 'sharedAgent'> => {
  const facts = isRecord(body) ? body : {};
  return { viewer: facts.viewer === 'guest' ? 'guest' : 'public', organization: filled(facts.organization), sharedAgent: toSharedAgent(facts.agent) };
};

export async function fetchSharedChat(id: string, signedIn: boolean, known?: SharedChat): Promise<SharedChat | 'member'> {
  const init = { method: 'GET' as const, base: `${sharedUrl()}/${id}${readQuery(true, known?.rev ?? null)}` };
  const body = await (signedIn ? call(init) : callOpen(init));
  noteGuest(id, isRecord(body) && body.viewer === 'guest');
  if (isRecord(body) && body.member === true) return 'member';
  if (known !== undefined && nothingNew(body)) {
    noteGuest(id, known.viewer === 'guest');
    return { ...known, ...tickets(body) };
  }
  return { ...toChatPage(body), ...sharedFacts(body) };
}

export async function fetchSharedChats(): Promise<SharedChatRow[]> {
  const body = await call({ method: 'GET', base: sharedUrl() });
  if (!isRecord(body) || !Array.isArray(body.chats)) throw unexpected();
  return body.chats.flatMap((row: unknown) =>
    isRecord(row) && typeof row.id === 'string' ? [{ id: row.id, title: str(row.title), access: accessOf(row.access), organization: filled(row.organization), agent: toSharedAgent(row.agent), updatedAt: num(row.updatedAt) }] : [],
  );
}

export const deleteChat = async (id: string): Promise<void> => {
  await call({ method: 'DELETE', base: `${chatsUrl()}/${id}` });
};
export const pinChat = async (id: string, pinned: boolean): Promise<void> => {
  await call({ method: pinned ? 'PUT' : 'DELETE', base: `${chatsUrl()}/${id}/pin` });
};
export const markChatUnread = async (id: string, unread: boolean): Promise<void> => {
  await call({ method: unread ? 'PUT' : 'DELETE', base: `${chatsUrl()}/${id}/unread` });
};
export const orderPinnedChats = async (ids: readonly string[]): Promise<void> => {
  await call({ method: 'PUT', base: `${chatsUrl()}/pins`, headers: JSON_HEADERS, body: JSON.stringify({ chats: ids }) });
};

export async function postChatMessage(id: string, text: string, files: readonly ChatFileInput[] = [], model: SentModel | null = null, repliesTo: string | null = null): Promise<SentMessage> {
  const body = await call({ method: 'POST', base: `${chatUrl(id)}/messages`, headers: JSON_HEADERS, body: JSON.stringify({ text, ...fileInputs(files), ...modelInput(model), ...(repliesTo === null ? {} : { repliesTo }) }) });
  if (!isRecord(body)) throw unexpected();
  return { message: toChatMessage(body.message), ticket: ticketOf(body), context: contextOf(body), sends: sendsOf(body) };
}

const forAgent = (agent: string | undefined): { headers?: typeof JSON_HEADERS; body?: string } => (agent === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify({ agent }) });

export const stopChat = async (id: string): Promise<void> => {
  await call({ method: 'POST', base: `${chatsUrl()}/${id}/stop` });
};

export async function retrySend(id: string, message: string, agent?: string): Promise<{ ticket: string; text: string | null; context: string | null }> {
  const body = await call({ method: 'POST', base: `${chatUrl(id)}/messages/${message}/ticket`, ...forAgent(agent) });
  return { ticket: ticketOf(body), text: isRecord(body) && typeof body.text === 'string' ? body.text : null, context: contextOf(body) };
}

export async function removeMessage(id: string, message: string): Promise<void> {
  await call({ method: 'DELETE', base: `${chatUrl(id)}/messages/${message}` });
}

export const retryTicket = async (id: string, message: string, agent?: string): Promise<string> => (await retrySend(id, message, agent)).ticket;
export const agentTickets = async (id: string, agent?: string): Promise<Pick<ChatPage, 'ticket' | 'watch'>> => tickets(await call({ method: 'POST', base: `${chatUrl(id)}/ticket`, ...forAgent(agent) }));
export const viewTicket = async (id: string, agent?: string): Promise<string> => (await agentTickets(id, agent)).ticket;
export const watchTicket = async (id: string, agent?: string): Promise<string> => (await agentTickets(id, agent)).watch;

export async function fetchWorkerParts(chat: string, worker: string): Promise<ChatPart[]> {
  const body = await call({ method: 'GET', base: `${chatsUrl()}/${chat}/workers/${encodeURIComponent(worker)}` });
  if (!isRecord(body) || !Array.isArray(body.parts)) throw unexpected();
  return body.parts.map(chatPartOf).filter((p): p is ChatPart => p !== null);
}
export const personName = (person: ChatPerson | undefined): string => person?.name ?? person?.email ?? 'A member';
