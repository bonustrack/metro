import type { AskedAgents } from '@metro-labs/client/api/chat-channel';
import type { LivePost } from '@metro-labs/client/api/chat-turns';
import type { Chat, ChatMessage, ChatPage } from '@metro-labs/client/api/chats';
import type { ChatActions, Conversation } from './chat-conversation.js';
import { waitingQuestion } from './chat-question.js';
import type { Face } from './chat-room.js';
import { pendingRun } from './chat-order.js';
import type { OutboxView } from './chat-outbox.js';
import { replyGoing, replyHolds } from './chat-turn.js';
import { chatWorkers, type ChatWorker } from './chat-workers.js';
import type { Holder } from './chat-withdraw.js';

const NAMES_SHOWN = 3;

export const isChannel = (chat: Pick<Chat, 'agents'>): boolean => chat.agents.length > 1;

export function askedOf(message: ChatMessage, own: string): AskedAgents {
  if (message.role !== 'user' || message.aside === true) return {};
  return message.asked ?? { [own]: message.answeredBy };
}

export function writerOf(message: ChatMessage, own: string): string {
  const heard = message.via === undefined ? undefined : Object.keys(message.asked ?? {})[0];
  return message.agent ?? heard ?? own;
}

export interface ThreadRoom {
  agentOf: (message: ChatMessage) => string;
  face: (agent: string) => Face;
  settled: (message: ChatMessage) => boolean;
  to: (message: ChatMessage) => string | undefined;
}

export function threadOf(messages: readonly ChatMessage[], own: string, face: ThreadRoom['face']): ThreadRoom {
  const agentOf = (message: ChatMessage): string => writerOf(message, own);
  const to = ({ repliesTo }: ChatMessage): string | undefined => {
    const answered = repliesTo === undefined ? undefined : messages.find((one) => one.id === repliesTo);
    return answered === undefined ? undefined : face(agentOf(answered)).name;
  };
  return { agentOf, face, to, settled: (message) => Object.values(askedOf(message, own)).every((reply) => reply !== null) };
}

const seenBy = (message: ChatMessage, agent: string, own: string): ChatMessage[] => {
  if (message.role === 'assistant') return writerOf(message, own) === agent ? [message] : [];
  const reply = askedOf(message, own)[agent];
  return reply === undefined ? [] : [{ ...message, answeredBy: reply }];
};

export const pageFor = (page: ChatPage, agent: string): ChatPage => (isChannel(page.chat) ? { ...page, messages: page.messages.flatMap((message) => seenBy(message, agent, page.chat.agent)) } : page);

const workingIn = (page: ChatPage): Set<string> => new Set((page.channel?.agents ?? []).flatMap((agent) => (agent.working ? [agent.id] : [])));

export function busyAgents(page: ChatPage): string[] {
  const working = workingIn(page);
  return page.chat.agents.filter((agent) => working.has(agent) || pendingRun(pageFor(page, agent).messages).length > 0);
}

export function quietCount(page: ChatPage): number {
  const last = page.messages.findLast((message) => message.role !== 'event');
  const agents = page.channel?.agents ?? [];
  if (last?.role !== 'user' || last.aside === true || last.asked === undefined || Object.keys(last.asked).length > 0) return 0;
  return agents.every((agent) => agent.read >= last.seq && !agent.working) ? agents.length : 0;
}

export const quietWords = (count: number): string => `Read by ${count === 1 ? '1 agent' : `${String(count)} agents`}, no reply`;

export function namesWords(names: readonly string[]): string {
  const more = names.length - NAMES_SHOWN;
  const shown = more > 1 ? [...names.slice(0, NAMES_SHOWN), `${String(more)} others`] : [...names];
  return shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1) ?? ''}`;
}

export const workingWords = (names: readonly string[]): string => `${namesWords(names)} ${names.length === 1 ? 'is' : 'are'} working`;

export interface AgentTalk {
  agent: string;
  talk: Conversation;
}

export interface StoredTalk extends AgentTalk {
  ticket: string;
}

export function holdersOf(message: ChatMessage, own: string, talks: readonly StoredTalk[]): Holder[] {
  const asked = Object.keys(askedOf(message, own));
  const holders = asked.flatMap((agent) => {
    const one = talks.find((talk) => talk.agent === agent);
    return one === undefined || one.talk.host === null || !one.talk.waiting.includes(message.id) ? [] : [{ agent, host: one.talk.host, ticket: one.ticket }];
  });
  return holders.length === asked.length ? holders : [];
}

export const showsPost = (post: LivePost | null): boolean => (post?.parts.length ?? 0) > 0;

export const speaks = ({ watched, post }: Pick<Conversation, 'watched' | 'post'>): boolean => watched || showsPost(post);

export const asksIn = ({ watched, reply, post }: Conversation): boolean =>
  (watched && replyGoing(reply.live) && waitingQuestion(reply.live.parts) !== null) || (post?.done === false && waitingQuestion(post.parts) !== null);

const works = ({ watched, reply, post, live }: Conversation): boolean =>
  (watched && (replyHolds(reply.live) || reply.live.phase === 'waiting')) || post?.done === false || (live.view?.workers.length ?? 0) > 0;

export function workingAgents(page: ChatPage, talks: readonly AgentTalk[]): string[] {
  const working = new Set([...workingIn(page), ...talks.flatMap(({ agent, talk }) => (works(talk) ? [agent] : []))]);
  return page.chat.agents.filter((agent) => working.has(agent));
}

export function workerAgent(page: ChatPage, talks: readonly AgentTalk[], path: string | undefined): string {
  if (path === undefined) return page.chat.agent;
  const worker = path.split('/')[0];
  const live = talks.find(({ talk }) => talk.workers.some((one) => one.id === worker));
  const stored = page.messages.findLast((message) => message.reply?.parts.some((part) => part.type === 'tool' && part.id === worker) === true);
  return stored === undefined ? (live?.agent ?? page.chat.agent) : writerOf(stored, page.chat.agent);
}

const liveParts = (talks: readonly AgentTalk[]): Conversation['reply']['live']['parts'] => talks.flatMap(({ talk }) => [...(talk.watched ? talk.reply.live.parts : []), ...(talk.post?.parts ?? [])]);

function allWorkers(messages: readonly ChatMessage[], talks: readonly AgentTalk[]): ChatWorker[] {
  const live = new Map(talks.flatMap(({ talk }) => talk.workers).map((worker) => [worker.id, worker]));
  const stored = chatWorkers(messages, [], false);
  const kept = new Set(stored.map((worker) => worker.id));
  return [...stored.map((worker) => live.get(worker.id) ?? worker), ...[...live.values()].filter((worker) => !kept.has(worker.id))];
}

export function joinTalks(base: Conversation, talks: readonly AgentTalk[], shown: OutboxView, send: ChatActions['send']): Conversation {
  const ownerOf = (worker: string): Conversation => talks.find(({ talk }) => talk.workers.some((one) => one.id === worker))?.talk ?? base;
  const watched = talks.some(({ talk }) => speaks(talk));
  const alive = talks.flatMap(({ talk }) => (talk.live.view === null ? [] : [talk.live.view]));
  const first = alive[0];
  return {
    ...base,
    queue: true,
    watched,
    last: true,
    nowAfter: null,
    waiting: [],
    liveAfter: null,
    post: null,
    shown,
    actions: { ...base.actions, send },
    workers: allWorkers(shown.messages, talks),
    reply: { ...base.reply, live: { ...base.reply.live, parts: liveParts(talks) } },
    live: {
      ...base.live,
      view: first === undefined ? base.live.view : { ...first, workers: alive.flatMap((view) => view.workers) },
      stop: talks.map(({ talk }) => talk.live.stop).find((stop) => stop !== null) ?? base.live.stop,
      stopWorker: (worker, all) => { ownerOf(worker).live.stopWorker(worker, all); },
    },
  };
}
