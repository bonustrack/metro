import { chatEventOf, chatFilesOf, chatReplyOf, chatSentModelOf, type ChatEvent, type ChatFile, type ChatReply, type SentModel } from '@metro-labs/core/chat';
import { chatLinkLabel, chatLinkOf, SOME_CHAT, withChatLinks } from '@metro-labs/core/chat-links';
import { chatMentionsOf, type ChatMention } from '@metro-labs/core/chat-mentions';
import { previewTextOf, type ChatLastMessage } from '@metro-labs/core/chat-preview';
import type { ChatTags } from '@metro-labs/core/chat-tags';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { signChatTicket, textDigest, type ChatSigner } from '@metro-labs/http/chat-ticket';
import type { Session } from '@metro-labs/http/user-token';
import { openSecret, sealSecret } from '@metro-labs/connectors/secrets';
import type { LastMessageBody } from '../db/chat-previews.js';
import type { ChatAccess, ChatSeat, Reach, RoleSeat } from '../db/chat-seats.js';
import type { Person } from '../db/chat-people.js';
import type { ChatRow, ChatShared, MessageRow } from '../db/chats.js';
import type { AskedAgents } from '../db/schema.js';

export type ChatActivity = 'working' | 'unread' | null;

export interface ChatView {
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
  roles: ChatRoleView[];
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

export interface ChatRoleView {
  id: string;
  name: string;
  access: ChatAccess;
}

export interface ChatGuest {
  id: string;
  email: string;
  access: ChatAccess;
}

export interface Viewer {
  session: Session;
  access: ChatAccess;
  guest: boolean;
}

export interface MessageView {
  id: string;
  seq: number;
  role: Exclude<MessageRow['role'], 'aside'>;
  author: string | null;
  replyTo: string | null;
  answeredBy: string | null;
  at: number;
  text: string | null;
  files: ChatFile[];
  model?: SentModel | null;
  mentions?: ChatMention[];
  aside?: true;
  via?: string;
  agent?: string;
  asked?: AskedAgents;
  repliesTo?: string;
  reply: ChatReply | null;
  event?: ChatEvent | null;
}

export interface ChatKeys {
  seal: Buffer;
  signer: ChatSigner;
}

const notSetUp = (what: string): ApiError => new ApiError(`Chats are not set up on this server: ${what} is unset.`, 503);

export function chatKeysOf(seal: Buffer | null, signer: ChatSigner | null): ChatKeys {
  if (seal === null) throw notSetUp('METRO_CONNECTORS_KEY');
  if (signer === null) throw notSetUp('METRO_AUTH_SIGNING_KEY');
  return { seal, signer };
}

export const senderOf = (person: Person | undefined): { name: string; email: string | null } => ({ name: person?.name ?? person?.email ?? 'A member', email: person?.email ?? null });

export const highest = (all: readonly (ChatAccess | null | undefined)[]): ChatAccess | null => (all.includes('write') ? 'write' : all.includes('read') ? 'read' : null);

export const memberAccess = (chat: ChatRow, user: string, { agent, seats, roles, held }: Reach): ChatAccess | null => {
  if (!agent) return null;
  if (chat.createdBy === user) return 'write';
  return highest([chat.shared === 'organization' ? chat.orgAccess : null, seats.find((seat) => seat.user === user)?.access, ...roles.filter((seat) => held.has(seat.role)).map((seat) => seat.access)]);
};

export const guestAccess = (user: string, seats: readonly ChatSeat[]): ChatAccess | null => seats.find((seat) => seat.guest && seat.user === user)?.access ?? null;

export const canManage = (chat: ChatRow, session: Session): boolean => chat.createdBy === session.userId || session.role === 'admin';

export const canShareOutside = (session: Session): boolean => session.role === 'admin';

export const isGroup = (chat: ChatRow, members: readonly string[], roles: readonly RoleSeat[] = []): boolean => chat.shared === 'organization' || roles.length > 0 || members.some((user) => user !== chat.createdBy);

export const sealTitle = (keys: ChatKeys, owner: string, chat: string, title: string): string => sealSecret(keys.seal, owner, `${chat}/title`, title, 'chat');

const UNREADABLE_TITLE = 'This title could not be read.';

export function openTitle(keys: ChatKeys, row: ChatRow): string {
  try {
    const value = openSecret(keys.seal, row.owner, `${row.id}/title`, row.title, 'chat');
    return typeof value === 'string' && value !== '' ? value : UNREADABLE_TITLE;
  } catch {
    log.warn({ chat: row.id }, 'chats: a chat title could not be opened');
    return UNREADABLE_TITLE;
  }
}

export const sealBody = (keys: ChatKeys, owner: string, chat: string, message: string, body: unknown): string =>
  sealSecret(keys.seal, owner, `${chat}/${message}`, body, 'chat');

function openBody(keys: ChatKeys, owner: string, row: MessageRow): unknown {
  try {
    return openSecret(keys.seal, owner, `${row.chat}/${row.id}`, row.body, 'chat');
  } catch {
    log.warn({ chat: row.chat, message: row.id }, 'chats: a chat message could not be opened');
    return null;
  }
}

const UNREADABLE: ChatReply = { parts: [], state: 'error', error: 'This reply could not be read.' };

const viaOf = (body: Record<string, unknown>): { via?: string } => {
  const via = chatLinkOf(body.via);
  return via === null ? {} : { via };
};

const repliesTo = (body: Record<string, unknown>): { repliesTo?: string } => {
  const id = parseId(body.repliesTo);
  return id === null ? {} : { repliesTo: id };
};

function userBody(body: unknown): Pick<MessageView, 'text' | 'files' | 'model' | 'mentions' | 'via' | 'repliesTo'> {
  if (!isRecord(body)) return { text: null, files: [], model: null, mentions: [] };
  return { text: typeof body.text === 'string' ? body.text : null, files: chatFilesOf(body.files) ?? [], model: chatSentModelOf(body.model), mentions: chatMentionsOf(body.mentions), ...viaOf(body), ...repliesTo(body) };
}

const writerOf = ({ agent }: MessageRow): { agent?: string } => (typeof agent === 'string' ? { agent } : {});

const askedIn = ({ asked }: MessageRow): { asked?: AskedAgents } => (asked === null || asked === undefined ? {} : { asked });

export function messageView(keys: ChatKeys, owner: string, row: MessageRow): MessageView {
  const body = openBody(keys, owner, row);
  const base = { id: row.id, seq: row.seq, author: row.author, replyTo: row.replyTo, answeredBy: null, at: row.at };
  if (row.role === 'aside') return { ...base, role: 'user', answeredBy: row.id, ...userBody(body), aside: true, reply: null };
  if (row.role === 'user') return { ...base, role: row.role, answeredBy: row.answeredBy, ...userBody(body), ...askedIn(row), reply: null };
  if (row.role === 'event') return { ...base, role: row.role, text: null, files: [], ...writerOf(row), reply: null, event: chatEventOf(body) };
  return { ...base, role: row.role, text: null, files: [], ...writerOf(row), reply: chatReplyOf(body) ?? UNREADABLE };
}

const linkWords = (title: string | null): string => (title === null ? SOME_CHAT : `#${chatLinkLabel(title)}`);

export function lastMessagePreview(keys: ChatKeys, row: ChatRow, raw: LastMessageBody | undefined, titleOf: (id: string) => string | null): ChatLastMessage | null {
  if (raw === undefined || raw.body === null) return null;
  try {
    const body = openSecret(keys.seal, row.owner, `${row.id}/${raw.id}`, raw.body, 'chat');
    const text = previewTextOf(raw.role, body, (words) => withChatLinks(words, ({ id }) => linkWords(titleOf(id))));
    return text === null ? null : { role: raw.role, author: isRecord(body) && 'via' in viaOf(body) ? null : raw.author, text, ...(raw.agent === null || raw.agent === row.agent ? {} : { agent: raw.agent }) };
  } catch {
    log.warn({ chat: row.id, message: raw.id }, 'chats: a last message preview could not be opened');
    return null;
  }
}

export interface ChatFacts {
  seats: readonly ChatSeat[];
  roles: readonly RoleSeat[];
  emails: ReadonlyMap<string, string>;
  pinned: boolean;
  activity: ChatActivity;
  tags: ChatTags;
  lastMessage?: ChatLastMessage | null;
}

export function chatView(keys: ChatKeys, row: ChatRow, viewer: Viewer, { seats, roles, emails, pinned, activity, tags, lastMessage }: ChatFacts): ChatView {
  const inside = seats.filter((seat) => !seat.guest);
  const member = !viewer.guest;
  return {
    id: row.id,
    agent: row.agent,
    agents: row.agents,
    title: openTitle(keys, row),
    createdBy: row.createdBy,
    shared: member ? row.shared : 'private',
    orgAccess: member ? row.orgAccess : 'write',
    public: row.public,
    access: viewer.access,
    members: member ? inside.map((seat) => seat.user) : [],
    readers: member ? inside.filter((seat) => seat.access === 'read').map((seat) => seat.user) : [],
    roles: member ? roles.map((seat) => ({ id: seat.role, name: seat.name, access: seat.access })) : [],
    guests: member ? seats.filter((seat) => seat.guest).map((seat) => ({ id: seat.user, email: emails.get(seat.user) ?? '', access: seat.access })) : [],
    pinned,
    manage: member && canManage(row, viewer.session),
    share: member && canShareOutside(viewer.session),
    activity,
    tags,
    ...(lastMessage === undefined ? {} : { lastMessage }),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface TicketContext {
  chat: ChatRow;
  agent?: string;
  session: Session;
  author?: string | null;
  name: string;
  email: string | null;
  admin: boolean;
  group: boolean;
  guest?: boolean;
  authorGuest?: boolean;
}

const claimsOf = (ctx: TicketContext) => ({
  organization: ctx.chat.owner,
  agent: ctx.agent ?? ctx.chat.agent,
  chat: ctx.chat.id,
  user: ctx.session.userId,
  ...(ctx.author === undefined || ctx.author === null ? {} : { author: ctx.author }),
  name: ctx.name,
  email: ctx.email,
  admin: ctx.admin,
  group: ctx.group,
  ...(ctx.chat.agents.length > 1 ? { room: true } : {}),
  ...(ctx.guest === true ? { guest: true } : {}),
  ...((ctx.authorGuest ?? ctx.guest) === true ? { authorGuest: true } : {}),
});

const viewTicket = (keys: ChatKeys, ctx: TicketContext, now: number, act: 'view' | 'watch' = 'view'): string =>
  signChatTicket(keys.signer, { ...claimsOf(ctx), act, message: null, digest: null, files: [] }, now);

export interface PageTickets {
  ticket: string;
  watch?: string;
}

export const pageTickets = (keys: ChatKeys, ctx: TicketContext, access: ChatAccess, now: number): PageTickets =>
  access === 'write' ? { ticket: viewTicket(keys, ctx, now) } : { ticket: '', watch: viewTicket(keys, ctx, now, 'watch') };

export const sendTicket = (keys: ChatKeys, ctx: TicketContext, message: string, input: { text: string; files: ChatFile[] }, now: number, context: string | null = null, act: 'send' | 'run' = 'send'): string =>
  signChatTicket(keys.signer, { ...claimsOf(ctx), act, message, digest: textDigest(input.text), files: input.files, context: context === null ? null : textDigest(context) }, now);
