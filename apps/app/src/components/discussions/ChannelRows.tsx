import type { ReactElement } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ChatMessage, ChatPage } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { answeredReplies } from '../../lib/chat-answered.js';
import { holdersOf, quietCount, quietWords, showsPost, threadOf, writerOf, type StoredTalk } from '../../lib/chat-channel-view.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import type { Directory, Replying } from '../../lib/chat-room.js';
import { modelProviders } from '../../lib/chat-workers.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { TalkBox } from './AgentBox.js';
import { threadRows } from './ChatMessages.js';
import { browserRow, type Answers } from './FeedRows.js';
import { LivePostRow, LiveReplyRow } from './LiveRows.js';
import { waitingRowOf } from './WaitingRow.js';

const UNDER_TEXT = { left: AVATAR_SIZE.row + 10 };

function repliedIn({ messages, chat }: ChatPage, { repliesTo }: ChatMessage): Replying | null {
  const answered = messages.find((one) => one.id === repliesTo);
  return answered === undefined ? null : { message: answered.id, agent: writerOf(answered, chat.agent) };
}

function waitingRow(page: ChatPage, talks: readonly StoredTalk[], message: ChatMessage): ReactElement | null {
  const chat = page.chat.id;
  const next = talks.find(({ talk }) => talk.nowAfter !== null);
  const host = next?.talk.nowAfter === message.id ? next.talk.host : null;
  const now = next === undefined || host === null ? null : { chat, host, ticket: next.ticket, message: message.id, agent: next.agent };
  return waitingRowOf({ chat, message, me: activeAccount()?.user.id ?? null, now, holders: holdersOf(message, page.chat.agent, talks), replying: repliedIn(page, message) });
}

function liveRows(page: ChatPage, one: StoredTalk, face: Directory['face']): ReactElement[] {
  const { agent, talk } = one;
  const rows: ReactElement[] = [];
  const guests = page.chat.guests.map((guest) => guest.id);
  if (talk.watched) rows.push(<TalkBox key={`live:${agent}`} chat={page.chat.id} talk={one}><LiveReplyRow agent={face(agent)} talk={talk} people={page.people} guests={guests} outside={false} onAnswer={talk.actions.answer} /></TalkBox>);
  if (talk.post !== null && showsPost(talk.post)) rows.push(<TalkBox key={`post:${agent}`} chat={page.chat.id} talk={one}><LivePostRow agent={face(agent)} post={talk.post} onAnswer={talk.actions.answerPost} /></TalkBox>);
  return rows;
}

function quietRow(page: ChatPage, shown: Conversation['shown']): ReactElement | null {
  const count = shown.messages.length === page.messages.length ? quietCount(page) : 0;
  return count === 0 ? null : <Column key="quiet" padding={UNDER_TEXT}><Text size="xs" color="secondary">{quietWords(count)}</Text></Column>;
}

export interface ChannelFeed {
  page: ChatPage;
  people: ChatPage['people'];
  talk: Conversation;
  talks: readonly StoredTalk[];
  answers: Answers;
  directory: Directory;
}

export function channelRows({ page, people, talk, talks, answers, directory: { face } }: ChannelFeed): ReactElement[] {
  const { shown } = talk;
  const { agent } = page.chat;
  const rows = threadRows({
    messages: shown.messages,
    keyOf: shown.keyOf,
    people,
    me: activeAccount()?.user.id ?? null,
    agent: face(agent),
    room: threadOf(shown.messages, agent, face),
    live: null,
    liveAfter: null,
    waiting: (message) => waitingRow(page, talks, message),
    onAnswer: answers.reply,
    providers: modelProviders(page.models),
    answeredBy: answeredReplies(page.messages, page.replyModels),
  });
  const extra = [...talks.flatMap((one) => liveRows(page, one, face)), quietRow(page, shown), browserRow(page.chat.id, talk)];
  return [...rows, ...extra.filter((row) => row !== null)];
}
