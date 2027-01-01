import { useCallback, useEffect, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { HttpError } from '@metro-labs/client/api/client';
import { decideApproval } from '@metro-labs/client/api/approvals';
import { answerLive, answerTurn, type LivePost } from '@metro-labs/client/api/chat-turns';
import { retrySend, viewTicket, type ChatMessage, type ChatPage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { refreshApprovals } from './agent-status.js';
import type { SentModel } from '@metro-labs/core/chat';
import type { ChatAnswers, ChatDecision } from '@metro-labs/core/chat-question';
import type { PickedFile } from './chat-files.js';
import { beingHanded, handSent, useHandOver, withFreshTicket } from './chat-handover.js';
import { answeredIds, firstAnchor, liveAnchor, pendingRun, queueAllowed, retryList, threadOrder } from './chat-order.js';
import { outboxView, outgoingMessage, sendOutgoing, settleOutgoing, unsentIds, useOutgoing, type OutboxView } from './chat-outbox.js';
import { refreshChat, sendChatMessage, useBoxStatus } from './chat-queries.js';
import { heldAs, holdGoOn, rememberSend, takeSend } from './chat-sends.js';
import { replyEnded, replyGoing, replyHolds, useLiveTurn, type LiveReply, type LiveTurn, type Pending, type Seat } from './chat-turn.js';
import { decidedWords } from './chat-words.js';
import { liveAllowed, pendingPost, streamAllowed, useChatLive, type ChatLive } from './chat-live.js';
import { nowAllowed, nowTarget } from './chat-now.js';
import { withdrawables } from './chat-withdraw.js';
import { READ_ONLY } from './chat-watch.js';
import { chatWorkers, type ChatWorker } from './chat-workers.js';
import { logError } from './log.js';
import { queryError } from './queries.js';

export interface ChatActions {
  send: (text: string, files?: readonly PickedFile[], model?: SentModel | null) => Promise<void>;
  decide: (approval: string, allow: boolean, quote?: string) => Promise<string>;
  answer: (approval: string, allow: boolean, answers?: ChatAnswers) => Promise<void>;
  answerPost: (approval: string, allow: boolean, answers?: ChatAnswers) => Promise<void>;
  retry: () => Promise<void>;
}

interface Waiting {
  target: ChatMessage | null;
  run: readonly ChatMessage[];
  queue: boolean;
}

const decisionOf = (allow: boolean, answers: ChatAnswers | undefined): ChatDecision => (answers === undefined ? { allow } : { allow, answers });

const pendingOf = (message: ChatMessage | null): Pending | null => (message === null ? null : { id: message.id, at: message.at });

export interface Decision {
  approval: string;
  allow: boolean;
  quote?: string;
}

export async function decideOn(client: QueryClient, host: string | null, { approval, allow, quote }: Decision, goOn: (text: string) => Promise<unknown>): Promise<string> {
  if (host === null) throw new Error('This agent cannot chat yet.');
  await decideApproval(approval, allow ? 'allow' : 'deny', baseFromSegment(host), quote);
  refreshApprovals(client, host).catch(logError('chat approvals'));
  if (!allow) return decidedWords(false, null);
  return goOn(`I approved it (${approval}). Go on.`).then(
    () => decidedWords(true, null),
    (err: unknown) => decidedWords(true, queryError(err, 'metro.box did not answer')),
  );
}

const readOnly = (): Promise<never> => Promise.reject(new Error(READ_ONLY));

const READ_ONLY_ACTIONS: ChatActions = { send: readOnly, decide: readOnly, answer: readOnly, answerPost: readOnly, retry: readOnly };

function useChatActions(page: ChatPage, host: string | null, waiting: Waiting, live: LiveTurn, again: () => void, reads: boolean, { agent, say }: Partial<Seat>): ChatActions {
  const client = useQueryClient();
  const { chat } = page;
  const renew = (): Promise<string> => viewTicket(chat.id, agent);
  const { target, run, queue } = waiting;
  const send = async (text: string, files: readonly PickedFile[] = [], model: SentModel | null = null): Promise<void> => {
    if (host === null) throw new Error('This agent cannot chat yet.');
    const shown = outgoingMessage(activeAccount()?.user.id ?? null, text, files, Date.now(), model);
    await sendOutgoing(chat.id, shown, files, () => sendChatMessage(client, host, chat.id, text, files, model));
  };
  const decide = (approval: string, allow: boolean, quote?: string): Promise<string> =>
    decideOn(client, host, { approval, allow, quote }, (goOn) => {
      if (target === null || !replyHolds(live)) return (say ?? send)(goOn);
      holdGoOn(heldAs(target.id, agent), goOn);
      return Promise.resolve();
    });
  const answer = async (approval: string, allow: boolean, answers?: ChatAnswers): Promise<void> => {
    if (host === null || target === null) throw new Error('This reply is over.');
    await withFreshTicket(page.ticket, renew, (ticket) => answerTurn(host, target.id, ticket, approval, decisionOf(allow, answers)));
  };
  const resend = async (message: ChatMessage): Promise<void> => {
    try {
      const { ticket, text, context } = await retrySend(chat.id, message.id, agent);
      rememberSend(heldAs(message.id, agent), ticket, text ?? message.text ?? '', message.files, context);
      if (host !== null) handSent(host, chat.id, message.id, false, agent);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) await refreshChat(client, chat.id);
      throw err;
    }
  };
  const retry = async (): Promise<void> => {
    if (target === null) return;
    if (live.again === 'send') for (const message of retryList(run, target, queue)) await resend(message);
    again();
  };
  const answerPost = async (approval: string, allow: boolean, answers?: ChatAnswers): Promise<void> => {
    if (host === null) throw new Error('This agent cannot chat yet.');
    await withFreshTicket(page.ticket, renew, (ticket) => answerLive(host, ticket, approval, decisionOf(allow, answers)));
  };
  return reads ? READ_ONLY_ACTIONS : { send, decide, answer, answerPost, retry };
}

const NONE: ReadonlySet<string> = new Set();

function useFirstSeen<T>(key: string, value: T): T {
  const [kept, setKept] = useState({ key, value });
  if (kept.key === key) return kept.value;
  setKept({ key, value });
  return value;
}

function usePassOn(target: ChatMessage | null, more: boolean, live: LiveTurn, pass: (id: string) => void): void {
  const ended = target !== null && more && replyEnded(live);
  const id = target?.id ?? null;
  useEffect(() => {
    if (ended && id !== null) pass(id);
  }, [ended, id, pass]);
}

export interface Conversation {
  host: string | null;
  reads: boolean;
  asker: string | null;
  status: ServerStatus | undefined;
  queue: boolean;
  reply: LiveReply;
  watched: boolean;
  last: boolean;
  nowAfter: string | null;
  waiting: string[];
  resends: number;
  liveAfter: string | null;
  liveSince: number | null;
  actions: ChatActions;
  workers: ChatWorker[];
  shown: OutboxView;
  live: ChatLive;
  post: LivePost | null;
}

interface Unanswered {
  run: ChatMessage[];
  target: ChatMessage | null;
  later: string[];
  attempt: number;
  pass: (id: string) => void;
  restart: () => void;
}

function useUnanswered(messages: readonly ChatMessage[]): Unanswered {
  const run = pendingRun(messages);
  const [passed, setPassed] = useState(NONE);
  const [attempt, setAttempt] = useState(0);
  const target = run.find((message) => !passed.has(message.id)) ?? null;
  const later = target === null ? [] : run.slice(run.indexOf(target) + 1).map((message) => message.id);
  const pass = useCallback((id: string) => { setPassed((now) => new Set([...now, id])); }, []);
  const restart = useCallback(() => {
    setPassed(NONE);
    setAttempt((n) => n + 1);
  }, []);
  return { run, target, later, attempt, pass, restart };
}

const readerSees = (live: LiveTurn): boolean => live.phase === 'live' || live.phase === 'waiting' || live.phase === 'done';

const isWatched = (target: ChatMessage | null, host: string | null, reads: boolean, live: LiveTurn): boolean => target !== null && host !== null && (!reads || readerSees(live));

const ticketOf = (page: ChatPage, reads: boolean): string => (reads ? page.watch : page.ticket);

const workersOf = (page: ChatPage, watched: boolean, turn: LiveTurn, live: ChatLive, asked: number | null): ChatWorker[] =>
  chatWorkers(page.messages, watched ? turn.parts : [], watched && replyGoing(turn), live.view?.workers ?? [], Date.now(), asked);

const nowAfterOf = (later: readonly string[], live: LiveTurn, writes: boolean, watched: boolean, status: ServerStatus | undefined, agent?: string): string | null =>
  nowTarget(later, live, writes && watched && nowAllowed(status), agent);

export function useConversation(page: ChatPage, host: string | null, reads: boolean, seat: Partial<Seat>): Conversation {
  const { agent } = seat;
  const status = useBoxStatus(host);
  const queue = queueAllowed(status);
  const ticket = ticketOf(page, reads);
  const { run, target, later, attempt, pass, restart } = useUnanswered(page.messages);
  const streams = streamAllowed(status);
  const reply = useLiveTurn(host, page.chat.id, pendingOf(target), ticket, attempt, streams, reads, seat);
  const writes = queue && !reads;
  useHandOver(writes, host, page.chat.id, later, agent);
  usePassOn(target, later.length > 0, reply.live, pass);
  const guess = useFirstSeen(`${target?.id ?? ''}:${String(attempt)}`, firstAnchor(run, target, target !== null && beingHanded(heldAs(target.id, agent))));
  const watched = isWatched(target, host, reads, reply.live);
  const actions = useChatActions(page, host, { target, run, queue }, reply.live, restart, reads, seat);
  const outgoing = useOutgoing(page.chat.id);
  useEffect(() => {
    settleOutgoing(page.chat.id, page.messages);
    for (const answered of answeredIds(page.messages)) takeSend(heldAs(answered, agent));
  }, [page.chat.id, page.messages, agent]);
  const ordered = threadOrder(page.messages);
  const live = useChatLive(host, page.chat.id, ticket, liveAllowed(status), streams, reads, undefined, agent);
  const asked = target?.at ?? null;
  const unsent = unsentIds(page.messages, outgoing);
  return {
    host,
    reads,
    asker: target?.author ?? null,
    status,
    queue,
    reply,
    watched,
    last: later.length === 0,
    nowAfter: nowAfterOf(later, reply.live, writes, watched, status, agent),
    waiting: withdrawables(later.filter((id) => !unsent.includes(id)), reply.live, writes, status),
    resends: target === null ? 0 : retryList(run, target, queue).length,
    liveAfter: liveAnchor(ordered, reply.live.answers, guess),
    liveSince: asked,
    actions,
    workers: workersOf(page, watched, reply.live, live, asked),
    shown: outboxView(ordered, outgoing),
    live,
    post: pendingPost(page.messages, live.post),
  };
}
