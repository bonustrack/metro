import { addressed } from '@metro-labs/core/chat-agents';
import { isAside, mentionsIn, type ChatMention } from '@metro-labs/core/chat-mentions';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { adminsAmong, peopleOf } from '../db/chat-people.js';
import { resumeAt } from '../db/chat-runs.js';
import { appendMessage, messageOf, replyOf, touchChat, WAITING_MAX, type MessageRow } from '../db/chats.js';
import { contextFor, quoteOf } from './heard.js';
import { mentionable, wordsOnly } from './mentions.js';
import { isGroup, messageView, pageTickets, sealBody, senderOf, sendTicket, type MessageView, type PageTickets, type TicketContext } from './model.js';
import { bodyOf, callerSender, isAdmin, messageInputOf, openChat, writable, type Caller, type ChatsDeps, type MessageInput, type OpenChat } from './read.js';

const groupOf = (open: OpenChat): boolean => isGroup(open.row, open.seats.map((seat) => seat.user), open.roles);

const isGuest = (open: OpenChat, user: string | null): boolean => open.seats.some((seat) => seat.guest && seat.user === user);

const contextOf = async (deps: ChatsDeps, caller: Caller, open: OpenChat): Promise<TicketContext> => ({
  chat: open.row,
  session: caller.session,
  ...(await callerSender(deps, caller)),
  admin: isAdmin(caller),
  group: groupOf(open),
  guest: caller.guest === true,
});

export interface AgentSend {
  agent: string;
  ticket: string;
  context?: string;
}

interface Sends {
  sends: AgentSend[];
  ticket: string;
  context?: string;
}

interface Sent extends Sends {
  message: MessageView;
}

function guestInput(caller: Caller, input: MessageInput): MessageInput {
  if (caller.guest !== true) return input;
  if (input.files.length > 0) throw new ApiError('A guest sends text only, no files.', 400);
  return { ...input, model: null };
}

async function sendsOf(deps: ChatsDeps, open: OpenChat, ctx: TicketContext, message: { id: string; seq: number; repliesTo?: string }, input: Pick<MessageInput, 'text' | 'files'>, agents: readonly string[]): Promise<Sends> {
  const now = deps.now();
  const sends: AgentSend[] = [];
  const quote = open.row.agents.length > 1 ? await quoteOf(deps.db(), open, message.repliesTo) : undefined;
  for (const agent of agents) {
    const context = await contextFor(deps.db(), open, agent, message.seq, quote);
    sends.push({ agent, ticket: sendTicket(open.keys, { ...ctx, agent }, message.id, input, now, context), ...(context === null ? {} : { context }) });
  }
  const first = sends[0];
  if (first === undefined) return { sends, ticket: sendTicket(open.keys, ctx, message.id, { ...input, text: `\u0000aside:${message.id}` }, now) };
  return { sends, ticket: first.ticket, ...(first.context === undefined ? {} : { context: first.context }) };
}

async function repliedTo(deps: ChatsDeps, open: OpenChat, body: unknown): Promise<MessageRow | null> {
  if (!isRecord(body) || body.repliesTo === undefined || body.repliesTo === null) return null;
  const id = parseId(body.repliesTo);
  const row = id === null ? null : await messageOf(deps.db(), open.row.id, id);
  if (row?.role !== 'assistant') throw new ApiError('repliesTo must be a message of an agent in this chat', 400);
  return row;
}

export const askedOfAll = (agents: readonly string[]): Record<string, null> => Object.fromEntries(agents.map((agent) => [agent, null]));

interface Heading {
  mentions: ChatMention[];
  aside: boolean;
  asked: string[];
}

async function headingOf(deps: ChatsDeps, caller: Caller, open: OpenChat, text: string, target: MessageRow | null): Promise<Heading> {
  const people = caller.guest === true ? [] : await mentionable(deps.db(), open.row, open.members, caller.session.userId, open.roles, open.seats.filter((seat) => seat.guest));
  const words = wordsOnly(text);
  const mentions = mentionsIn(words, people);
  const aside = target === null && isAside(words, people, open.row.agents);
  const asked = addressed({ mentions: mentions.map(({ id }) => id), repliesTo: target?.agent ?? null, aside }, open.row.agents);
  return { mentions, aside, asked };
}

export async function postMessage(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown): Promise<Sent> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  const input = guestInput(caller, messageInputOf(body));
  const target = await repliedTo(deps, open, body);
  const { mentions, aside, asked } = await headingOf(deps, caller, open, input.text, target);
  const link = target === null ? {} : { repliesTo: target.id };
  const now = deps.now();
  const id = newId();
  const sealed = sealBody(open.keys, caller.owner, open.row.id, id, { ...bodyOf(input, mentions), ...link });
  const row = { id, chat: open.row.id, role: aside ? ('aside' as const) : ('user' as const), author: caller.session.userId, replyTo: null, answeredBy: null, body: sealed, at: now, asked: aside ? null : askedOfAll(asked) };
  const seq = await appendMessage(deps.db(), row, [], { wakes: !aside });
  if (seq === null) throw new ApiError(`${String(WAITING_MAX)} messages already wait for the agent in this chat. Wait for its reply, or use Try again on one of them.`, 409);
  deps.live?.chat(caller.owner, open.row.id);
  deps.agents?.wake();
  const sends = await sendsOf(deps, open, await contextOf(deps, caller, open), { id, seq, ...link }, input, asked);
  return { message: messageView(open.keys, caller.owner, { ...row, seq }), ...sends };
}

const REPLIED = 'This message already has a reply.';

async function waitingFor(deps: ChatsDeps, open: OpenChat, message: MessageRow, body: unknown): Promise<string[]> {
  const asked = Object.entries(message.asked ?? { [open.row.agent]: null });
  const answered = asked.length === 1 && (message.answeredBy !== null || (await replyOf(deps.db(), open.row.id, message.id)) !== null);
  const only = isRecord(body) && body.agent !== undefined ? parseId(body.agent) : undefined;
  const waiting = asked.flatMap(([agent, reply]) => (!answered && reply === null && open.row.agents.includes(agent) && (only === undefined || only === agent) ? [agent] : []));
  if (waiting.length === 0) throw new ApiError(REPLIED, 409);
  return waiting;
}

async function retried(deps: ChatsDeps, caller: Caller, chat: string, rawMessage: string): Promise<MessageRow> {
  const id = parseId(rawMessage);
  const message = id === null ? null : await messageOf(deps.db(), chat, id);
  if (message?.role !== 'user') throw new ApiError('no such message', 404);
  if (caller.guest === true && message.author !== caller.session.userId) throw new ApiError('Only the person who wrote this message, or a member of the organization, can send it again.', 403);
  return message;
}

export async function retryTicket(deps: ChatsDeps, caller: Caller, rawId: string, rawMessage: string, body: unknown = null): Promise<Sends & { text: string }> {
  const open = await openChat(deps, caller, rawId);
  writable(open);
  const message = await retried(deps, caller, open.row.id, rawMessage);
  const waiting = await waitingFor(deps, open, message, body);
  const { text, files, via, repliesTo } = messageView(open.keys, caller.owner, message);
  if (via !== undefined) throw new ApiError('This message came from another chat of the agent. Write here to have the agent answer it.', 409);
  if (text === null) throw new ApiError('This message could not be read, so it cannot be sent again.', 409);
  const [author] = await peopleOf(deps.db(), [message.author ?? caller.session.userId]);
  await touchChat(deps.db(), open.row.id, deps.now());
  if (message.seq <= open.row.stoppedSeq) await resumeAt(deps.db(), open.row.id, message.seq);
  const admins = await adminsAmong(deps.db(), caller.owner, author === undefined ? [] : [author.id]);
  const ctx = { chat: open.row, session: caller.session, author: message.author, ...senderOf(author), admin: author !== undefined && admins.has(author.id), group: groupOf(open), guest: caller.guest === true, authorGuest: isGuest(open, message.author) };
  return { ...(await sendsOf(deps, open, ctx, { id: message.id, seq: message.seq, ...(repliesTo === undefined ? {} : { repliesTo }) }, { text, files }, waiting)), text };
}

export async function watchTicket(deps: ChatsDeps, caller: Caller, rawId: string, body: unknown = null): Promise<PageTickets> {
  const open = await openChat(deps, caller, rawId);
  const agent = isRecord(body) && body.agent !== undefined ? parseId(body.agent) : open.row.agent;
  if (agent === null || !open.row.agents.includes(agent)) throw new ApiError('no such agent in this chat', 404);
  return pageTickets(open.keys, { ...(await contextOf(deps, caller, open)), agent }, open.access, deps.now());
}
