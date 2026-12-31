import { type ReactElement, useMemo } from 'react';
import type { ChatPart } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import type { Chat, ChatPage as Page } from '@metro-labs/client/api/chats';
import { threadRows, type AgentFace } from './ChatMessages.js';
import { isOwn } from '../../lib/chat-recall.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { Answer, WorkerStates } from './ChatParts.js';
import { browserAllowed } from '../../lib/chat-live.js';
import { BrowserRow } from './LiveBrowser.js';
import { LivePostRow, LiveReplyRow, SendNowRow } from './LiveRows.js';
import type { WorkerStop } from './WorkerView.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { latestWorkerParts, modelProviders } from '../../lib/chat-workers.js';
import type { AnsweredBy } from '../../lib/chat-answered.js';
import type { LiveTurn } from '../../lib/chat-turn.js';

export const shownLength = (parts: readonly ChatPart[]): number => parts.reduce((n, part) => n + (part.type === 'text' ? part.text.length : 100), 0);

export interface Answers {
  reply: Answer;
  post: Answer;
}

export interface FeedPage {
  chat: Pick<Chat, 'id' | 'guests'>;
  ticket: Page['ticket'];
  people: Page['people'];
  models: Page['models'];
}

function nowRow(page: FeedPage, talk: Conversation, me: string | null): { after: string; row: ReactElement } | null {
  const after = talk.nowAfter;
  const message = after === null ? undefined : talk.shown.messages.find((one) => one.id === after);
  if (talk.host === null || message === undefined) return null;
  const ask = { chat: page.chat.id, host: talk.host, ticket: page.ticket, message: message.id };
  return { after: message.id, row: <SendNowRow key="now" ask={ask} own={isOwn(message, me)} /> };
}

export function browserRow(chat: string, { host, status, reads, live }: Conversation): ReactElement | null {
  const id = live.view?.browser;
  if (host === null || !browserAllowed(status) || (!id && !live.browserEnded)) return null;
  return <BrowserRow key={`browser-${chat}`} host={host} reads={reads} chat={chat} id={id} />;
}

export function feedRows(page: FeedPage, talk: Conversation, agent: AgentFace, answers: Answers, outside = false, answeredBy?: ReadonlyMap<string, AnsweredBy>): ReactElement[] {
  const { shown, watched, post } = talk;
  const me = activeAccount()?.user.id ?? null;
  const guests = page.chat.guests.map((guest) => guest.id);
  const live = watched ? <LiveReplyRow key="live" agent={agent} talk={talk} people={page.people} guests={guests} outside={outside} onAnswer={answers.reply} /> : null;
  const rows = threadRows({ messages: shown.messages, keyOf: shown.keyOf, people: page.people, me, agent, live, liveAfter: talk.liveAfter, now: nowRow(page, talk, me), onAnswer: answers.reply, providers: modelProviders(page.models), answeredBy });
  if (post !== null) rows.push(<LivePostRow key="post" agent={agent} post={post} onAnswer={answers.post} />);
  const browser = browserRow(page.chat.id, talk);
  if (browser !== null) rows.push(browser);
  return rows;
}

const NO_PARTS: ChatPart[] = [];
const NO_WORKERS: LiveWorker[] = [];

export function useWorkerStates(page: Pick<Page, 'messages'>, talk: Conversation): WorkerStates {
  const running = talk.live.view?.workers ?? NO_WORKERS;
  const parts = talk.watched ? talk.reply.live.parts : NO_PARTS;
  return useMemo(() => ({ parts: latestWorkerParts(page.messages, parts), running: new Map(running.map((w) => [w.id, w])) }), [page.messages, parts, running]);
}

export const feedChange = ({ shown, watched, reply, post, live }: Conversation): string => `${live.view?.browser ?? ''}:${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}:${String(shownLength(post?.parts ?? []))}`;

export const liveOf = (talk: Conversation): LiveTurn | null => (talk.watched ? talk.reply.live : null);

export function workerStop(talk: Conversation): WorkerStop | null {
  const { view, stop, stopWorker } = talk.live;
  return view === null || talk.reads ? null : { state: stop, ask: stopWorker };
}
