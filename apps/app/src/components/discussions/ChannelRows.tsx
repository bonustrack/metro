import type { ReactElement } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ChatPage } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { answeredReplies } from '../../lib/chat-answered.js';
import { quietCount, quietWords, showsPost, threadOf, type StoredTalk } from '../../lib/chat-channel-view.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { isOwn } from '../../lib/chat-recall.js';
import type { Directory } from '../../lib/chat-room.js';
import { modelProviders } from '../../lib/chat-workers.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { TalkBox } from './AgentBox.js';
import { threadRows } from './ChatMessages.js';
import { browserRow, type Answers } from './FeedRows.js';
import { LivePostRow, LiveReplyRow, SendNowRow } from './LiveRows.js';

const UNDER_TEXT = { left: AVATAR_SIZE.row + 10 };

function nowRow(page: ChatPage, shown: Conversation['shown'], talks: readonly StoredTalk[]): { after: string; row: ReactElement } | null {
  const waiting = talks.find(({ talk }) => talk.nowAfter !== null);
  const message = waiting === undefined ? undefined : shown.messages.find((one) => one.id === waiting.talk.nowAfter);
  if (waiting === undefined || message === undefined || waiting.talk.host === null) return null;
  const ask = { chat: page.chat.id, host: waiting.talk.host, ticket: waiting.ticket, message: message.id, agent: waiting.agent };
  return { after: message.id, row: <SendNowRow key="now" ask={ask} own={isOwn(message, activeAccount()?.user.id ?? null)} /> };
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
    now: nowRow(page, shown, talks),
    onAnswer: answers.reply,
    providers: modelProviders(page.models),
    answeredBy: answeredReplies(page.messages, page.replyModels),
  });
  const extra = [...talks.flatMap((one) => liveRows(page, one, face)), quietRow(page, shown), browserRow(page.chat.id, talk)];
  return [...rows, ...extra.filter((row) => row !== null)];
}
