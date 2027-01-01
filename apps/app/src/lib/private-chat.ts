import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, type Query } from '@tanstack/react-query';
import { tokensOf, type ChatFile, type ChatReply, type SentModel } from '@metro-labs/core/chat';
import type { ChatAnswers, ChatDecision } from '@metro-labs/core/chat-question';
import { randomBytes } from '@metro-labs/client/platform';
import { decideApproval } from '@metro-labs/client/api/approvals';
import { closeEphemeralKeepalive, ephemeralHistoryFrom, sendEphemeralTurn, startEphemeralChat, uploadEphemeralFile } from '@metro-labs/client/api/chat-ephemeral';
import { answerLive, answerTurn, stopTurn, type LivePost, type TurnChoice } from '@metro-labs/client/api/chat-turns';
import type { ChatMessage, ChatPerson } from '@metro-labs/client/api/chats';
import type { BoxServer, ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { activeAccount } from '@metro-labs/client/auth/account';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { refreshApprovals } from './agent-status.js';
import type { ModelChoice } from './chat-choice.js';
import type { Conversation } from './chat-conversation.js';
import type { EffortChoice } from './chat-effort.js';
import type { PickedFile } from './chat-files.js';
import { liveAllowed, pendingPost, streamAllowed, useChatLive } from './chat-live.js';
import { useBoxStatus } from './chat-queries.js';
import { replyGoing, type LiveTurn } from './chat-turn.js';
import { decidedWords } from './chat-words.js';
import { chatWorkers } from './chat-workers.js';
import { logError } from './log.js';
import { watchTurn, type TurnResult } from './private-watch.js';
import { queryError } from './queries.js';
import { WEB } from './style.js';

export interface PrivateFirstMessage {
  text: string;
  files: PickedFile[];
  model: SentModel | null;
  effort: EffortChoice;
  pick: ModelChoice;
}

export interface PrivateChatSession {
  renewal: string;
  chat: string;
  ticket: string;
  expiresAt: number;
  server: BoxServer;
  first: PrivateFirstMessage;
}

export interface PrivateChatState {
  talk: Conversation;
  messages: ChatMessage[];
  people: ChatPerson[];
  effort: EffortChoice;
  setEffort: (next: EffortChoice) => void;
  model: ModelChoice;
  setModel: (next: ModelChoice) => void;
  ticket: () => string;
  renewTicket: () => Promise<string>;
  close: () => void;
}

const IDLE_TURN: LiveTurn = { phase: 'idle', parts: [], state: null, error: null, delivery: 'pending', again: 'send', answers: [] };
const RENEW_BEFORE_MS = 60_000;
const PRIVATE_CHAT_SINCE = '0.1.0-beta.423';

export const privateAllowed = (status: ServerStatus | undefined): boolean => status?.state === 'live' && !olderThan(status.version, PRIVATE_CHAT_SINCE);

const decisionOf = (allow: boolean, answers: ChatAnswers | undefined): ChatDecision => (answers === undefined ? { allow } : { allow, answers });

const rowKeyOf = (id: string): string => id;

function localId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = randomBytes(11);
  return Array.from(bytes, (byte, index) => alphabet[byte % (index === 0 ? 62 : 64)]).join('');
}

function mePerson(): ChatPerson[] {
  const account = activeAccount();
  if (account === null) return [];
  return [{ id: account.user.id, name: account.user.name, email: account.user.email, picture: account.user.picture }];
}

function userMessage(id: string, seq: number, author: string | null, text: string, files: ChatFile[], model: SentModel | null): ChatMessage {
  return { id, seq, role: 'user', author, replyTo: null, answeredBy: null, at: Date.now(), text, files, model, mentions: [], reply: null, event: null };
}

function replyMessage(id: string, seq: number, replyTo: string | null, reply: ChatReply): ChatMessage {
  return { id, seq, role: 'assistant', author: null, replyTo, answeredBy: null, at: Date.now(), text: null, files: [], model: null, reply, event: null };
}

function commitFinishedReply(messages: readonly ChatMessage[], targetId: string, result: TurnResult): ChatMessage[] {
  const replyId = localId();
  const nextSeq = (messages.at(-1)?.seq ?? 0) + 1;
  const sentAt = messages.find((message) => message.id === targetId)?.at;
  const took = sentAt === undefined ? {} : { ms: Math.max(0, Date.now() - sentAt) };
  const reply: ChatReply = { parts: result.parts, state: result.state, error: result.error, ...took, ...tokensOf(result.tokens) };
  const updated = messages.map((message) => (message.id === targetId ? { ...message, answeredBy: replyId } : message));
  return [...updated, replyMessage(replyId, nextSeq, targetId, reply)];
}

function commitFinishedPost(messages: readonly ChatMessage[], post: LivePost): ChatMessage[] {
  if (messages.some((message) => message.id === post.id)) return [...messages];
  const nextSeq = (messages.at(-1)?.seq ?? 0) + 1;
  const reply: ChatReply = { parts: post.parts, state: post.state ?? 'done', error: null, ...tokensOf(post.tokens) };
  return [...messages, replyMessage(post.id, nextSeq, null, reply)];
}

function purgeFileCache(client: ReturnType<typeof useQueryClient>, chat: string): void {
  client.removeQueries({
    predicate: (query: Query): boolean => Array.isArray(query.queryKey) && query.queryKey.includes('chat-file') && query.queryKey.includes(chat),
  });
}

function useCloseOnLeave(host: string, chat: string, getTicket: () => string, client: ReturnType<typeof useQueryClient>, abortRef: { current: AbortController | null }): { close: () => void; closedRef: { current: boolean } } {
  const closedRef = useRef(false);
  const close = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    abortRef.current?.abort();
    closeEphemeralKeepalive(host, chat, getTicket());
    purgeFileCache(client, chat);
  }, [host, chat, getTicket, client, abortRef]);
  useEffect(() => {
    if (!WEB || typeof window === 'undefined') return () => { close(); };
    const onLeave = (): void => { close(); };
    const onReturn = (event: PageTransitionEvent): void => { if (event.persisted) window.location.reload(); };
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('pageshow', onReturn);
    return () => {
      window.removeEventListener('pageshow', onReturn);
      window.removeEventListener('pagehide', onLeave);
      close();
    };
  }, [close]);
  return { close, closedRef };
}

function useTicketRef(session: PrivateChatSession): { current: () => string; renew: (force?: boolean) => Promise<string> } {
  const ref = useRef({ ticket: session.ticket, expiresAt: session.expiresAt });
  const current = useCallback(() => ref.current.ticket, []);
  const renew = useCallback(async (force = false): Promise<string> => {
    if (!force && Date.now() < ref.current.expiresAt - RENEW_BEFORE_MS) return ref.current.ticket;
    const fresh = await startEphemeralChat(session.server.id, session.chat, session.renewal);
    ref.current = { ticket: fresh.ticket, expiresAt: fresh.expiresAt };
    return fresh.ticket;
  }, [session.server.id, session.chat, session.renewal]);
  return { current, renew };
}

function choiceOf(effort: EffortChoice, model: ModelChoice): TurnChoice {
  return { ...(effort === null ? {} : { effort }), ...(model === null ? {} : { model }) };
}

function withUserMessage(prior: readonly ChatMessage[], id: string, text: string, files: readonly ChatFile[], sentModel: SentModel | null): ChatMessage[] {
  return [...prior, userMessage(id, (prior.at(-1)?.seq ?? 0) + 1, activeAccount()?.user.id ?? null, text, [...files], sentModel)];
}

async function uploadPickedFiles(host: string, messageId: string, files: readonly PickedFile[], metas: readonly ChatFile[], ticket: string, signal: AbortSignal): Promise<void> {
  for (let i = 0; i < files.length; i += 1) {
    const picked = files[i];
    const meta = metas[i];
    if (signal.aborted) return;
    if (picked !== undefined && meta !== undefined) await uploadEphemeralFile(host, messageId, meta, ticket, await picked.body(), signal);
  }
}

interface LastSend {
  id: string;
  text: string;
  files: readonly PickedFile[];
  metas: ChatFile[];
  model: SentModel | null;
  prior: readonly ChatMessage[];
  sent: boolean;
}

interface ActionDeps {
  host: string;
  active: { id: string; at: number } | null;
  renewTicket: (force?: boolean) => Promise<string>;
  runTurn: (text: string, files: readonly PickedFile[], sentModel: SentModel | null) => Promise<void>;
  again: () => Promise<void>;
  client: ReturnType<typeof useQueryClient>;
}

function usePrivateActions({ host, active, renewTicket, runTurn, again, client }: ActionDeps): Conversation['actions'] {
  const send = useCallback(async (text: string, files: readonly PickedFile[] = [], sentModel: SentModel | null = null): Promise<void> => {
    await runTurn(text, files, sentModel);
  }, [runTurn]);
  const decide = useCallback(async (approval: string, allow: boolean): Promise<string> => {
    await decideApproval(approval, allow ? 'allow' : 'deny', baseFromSegment(host));
    refreshApprovals(client, host).catch(logError('private chat approvals'));
    if (allow) runTurn(`I approved it (${approval}). Go on.`, [], null).catch(logError('private chat approval follow-up'));
    return decidedWords(allow, null);
  }, [client, host, runTurn]);
  const answer = useCallback(async (approval: string, allow: boolean, answers?: ChatAnswers): Promise<void> => {
    if (active === null) return;
    await answerTurn(host, active.id, await renewTicket(false), approval, decisionOf(allow, answers));
  }, [active, host, renewTicket]);
  const answerPost = useCallback(async (approval: string, allow: boolean, answers?: ChatAnswers): Promise<void> => {
    await answerLive(host, await renewTicket(false), approval, decisionOf(allow, answers));
  }, [host, renewTicket]);
  return { send, decide, answer, answerPost, retry: again };
}

interface Stopping {
  stopping: boolean;
  stopError: string | null;
  stop: () => void;
  clear: () => void;
}

function useStopTurn(host: string, turn: string | null, renewTicket: () => Promise<string>): Stopping {
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const clear = useCallback(() => { setStopping(false); setStopError(null); }, []);
  const stop = useCallback(() => {
    if (turn === null || stopping) return;
    setStopping(true);
    setStopError(null);
    renewTicket().then((ticket) => stopTurn(host, turn, ticket)).catch((err: unknown) => {
      setStopping(false);
      setStopError(queryError(err, 'Could not stop this reply.'));
    });
  }, [turn, host, renewTicket, stopping]);
  return { stopping, stopError, stop, clear };
}

export function usePrivateChat(session: PrivateChatSession): PrivateChatState {
  const client = useQueryClient();
  const host = session.server.host;
  const status = useBoxStatus(host);
  const streams = streamAllowed(status);
  const people = useMemo(mePerson, []);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [effort, setEffort] = useState<EffortChoice>(session.first.effort);
  const [model, setModel] = useState<ModelChoice>(session.first.pick);
  const [active, setActive] = useState<{ id: string; at: number } | null>(null);
  const [liveTurn, setLiveTurn] = useState<LiveTurn>(IDLE_TURN);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const choiceRef = useRef({ effort, model });
  choiceRef.current = { effort, model };
  const abortRef = useRef<AbortController | null>(null);
  const lastRef = useRef<LastSend | null>(null);
  const turnRef = useRef<Promise<void>>(Promise.resolve());
  const { current: ticket, renew: renewTicket } = useTicketRef(session);
  const { stopping, stopError, stop, clear: clearStop } = useStopTurn(host, active?.id ?? null, renewTicket);
  const { close, closedRef } = useCloseOnLeave(host, session.chat, ticket, client, abortRef);
  const live = useChatLive(host, session.chat, ticket(), liveAllowed(status), streams, false, () => renewTicket(true));

  useEffect(() => {
    const post = live.post;
    if (post === null || !post.done) return;
    messagesRef.current = commitFinishedPost(messagesRef.current, post);
    setMessages(messagesRef.current);
  }, [live.post]);

  const follow = useCallback(async (last: LastSend, control: AbortController): Promise<void> => {
    try {
      if (!last.sent) {
        const currentTicket = await renewTicket(false);
        await uploadPickedFiles(host, last.id, last.files, last.metas, currentTicket, control.signal);
        if (control.signal.aborted) return;
        setLiveTurn((prev) => ({ ...prev, phase: 'starting' }));
        await sendEphemeralTurn(host, { ticket: currentTicket, message: last.id, text: last.text, files: last.metas, history: ephemeralHistoryFrom(last.prior, people), choice: choiceOf(choiceRef.current.effort, choiceRef.current.model) }, control.signal);
        last.sent = true;
      }
      const result = await watchTurn(host, last.id, renewTicket, streams, control.signal, setLiveTurn);
      if (control.signal.aborted) return;
      messagesRef.current = commitFinishedReply(messagesRef.current, last.id, result);
      setMessages(messagesRef.current);
      setActive(null);
      setLiveTurn(IDLE_TURN);
      clearStop();
    } catch (err) {
      if (!control.signal.aborted) setLiveTurn((prev) => ({ ...prev, phase: 'failed', error: queryError(err, 'The agent could not be reached.'), again: 'send' }));
    }
  }, [host, people, renewTicket, streams, clearStop]);

  const begin = useCallback((text: string, files: readonly PickedFile[], model: SentModel | null, prior: readonly ChatMessage[]): Promise<void> => {
    const control = new AbortController();
    abortRef.current = control;
    const metas: ChatFile[] = files.map((file) => ({ id: localId(), name: file.name, type: file.type, size: file.size }));
    const last: LastSend = { id: localId(), text, files, metas, model, prior, sent: false };
    lastRef.current = last;
    messagesRef.current = withUserMessage(prior, last.id, text, metas, model);
    setMessages(messagesRef.current);
    setActive({ id: last.id, at: Date.now() });
    clearStop();
    setLiveTurn({ ...IDLE_TURN, phase: files.length > 0 ? 'uploading' : 'starting', answers: [last.id] });
    return follow(last, control);
  }, [follow, clearStop]);

  const runTurn = useCallback((text: string, files: readonly PickedFile[], model: SentModel | null): Promise<void> => {
    turnRef.current = turnRef.current.then(() => (closedRef.current ? undefined : begin(text, files, model, messagesRef.current)));
    return turnRef.current;
  }, [begin, closedRef]);

  const again = useCallback((): Promise<void> => {
    const last = lastRef.current;
    if (last === null) return Promise.resolve();
    turnRef.current = turnRef.current.then(() => {
      if (closedRef.current) return undefined;
      if (!last.sent) return begin(last.text, last.files, last.model, last.prior);
      const control = new AbortController();
      abortRef.current = control;
      setLiveTurn((prev) => ({ ...prev, phase: 'live', error: null }));
      const watching = follow(last, control);
      last.sent = false;
      return watching;
    });
    return turnRef.current;
  }, [begin, closedRef, follow]);

  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    runTurn(session.first.text, session.first.files, session.first.model).catch(logError('private chat start'));
  }, [runTurn, session.first]);

  const actions = usePrivateActions({ host, active, renewTicket, runTurn, again, client });
  const watched = active !== null;
  const workers = useMemo(() => chatWorkers(messages, watched ? liveTurn.parts : [], watched && replyGoing(liveTurn), live.view?.workers ?? [], Date.now(), active?.at ?? null), [messages, watched, liveTurn, live.view, active]);
  const talk: Conversation = {
    host, reads: false, asker: activeAccount()?.user.id ?? null, status, queue: false,
    reply: { live: liveTurn, stopping, stopError, stop }, watched, last: true, nowAfter: null, waiting: [], resends: 0,
    liveAfter: active?.id ?? null, liveSince: active?.at ?? null, actions, workers,
    shown: { messages, keyOf: rowKeyOf }, live, post: pendingPost(messages, live.post),
  };
  return { talk, messages, people, effort, setEffort, model, setModel, ticket, renewTicket, close };
}
