import { type ReactNode, useState } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { LivePost } from '@metro-labs/client/api/chat-turns';
import type { ChatPerson } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { LiveMark } from './ActivityDot.js';
import { AgentReply, type AgentFace } from './ChatMessages.js';
import { ApprovalAnswererContext, type Answer } from './ChatParts.js';
import { GUEST_ANSWERS, replyAnswerer } from '../../lib/chat-askers.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { sendNow, type NowAsk } from '../../lib/chat-now.js';
import { noteKind, replyGoing, type LiveTurn } from '../../lib/chat-turn.js';
import { useAction } from '../../lib/use-action.js';
import { AVATAR_SIZE } from '../ui/sizes.js';

const unanswered = (count: number): string => (count > 1 ? 'The agent has not answered these messages.' : 'The agent has not answered this message.');

function TryAgain({ live, count, onRetry }: { live: LiveTurn; count: number; onRetry: () => Promise<void> }): ReactNode {
  const { busy, error: failed, run } = useAction();
  const retry = (): void => {
    run(onRetry, 'The agent could not be reached.');
  };
  return (
    <Column gap={10} align="start">
      <Text size="sm" color="secondary">{live.phase === 'missing' ? unanswered(count) : (live.error ?? 'The agent could not be reached.')}</Text>
      {live.again === 'send' && count === 0 ? null : <Button color="secondary" size="sm" label="Try again" loading={busy} disabled={busy} onPress={retry} />}
      {failed === null ? null : <Text size="sm" color="danger">{failed}</Text>}
    </Column>
  );
}

const WAITING = 'Waiting for the agent to finish another chat.';
const UNSAVED = 'This reply could not be saved on metro.box, so it is gone once you leave this page.';

interface NoteProps {
  live: LiveTurn;
  since: number | null;
  last: boolean;
  count: number;
  stopError: string | null;
  onRetry: () => Promise<void>;
}

function LiveNote({ live, since, last, count, stopError, onRetry }: NoteProps): ReactNode {
  const kind = noteKind(live, last, stopError);
  if (kind === 'placeholder') return <LiveMark since={since} />;
  if (kind === 'stopError') return <Text size="sm" color="danger">{stopError}</Text>;
  if (kind === 'waiting' || kind === 'unsaved') return <Text size="sm" color="secondary">{kind === 'waiting' ? WAITING : UNSAVED}</Text>;
  return kind === 'tryAgain' ? <TryAgain live={live} count={count} onRetry={onRetry} /> : null;
}

interface LiveReplyProps {
  agent: AgentFace;
  talk: Conversation;
  people: ChatPerson[];
  guests: readonly string[];
  outside: boolean;
  onAnswer: Answer;
}

export function LiveReplyRow({ agent, talk, people, guests, outside, onAnswer }: LiveReplyProps): ReactNode {
  const { reply, last, actions } = talk;
  return (
    <ApprovalAnswererContext.Provider value={outside ? GUEST_ANSWERS : replyAnswerer(talk, activeAccount()?.user.id ?? null, people, guests)}>
      <AgentReply
        agent={agent}
        since={talk.liveSince}
        parts={reply.live.parts}
        live={replyGoing(reply.live)}
        settled={reply.live.phase === 'done'}
        state={reply.live.state}
        error={reply.live.error}
        note={<LiveNote live={reply.live} since={talk.liveSince} last={last} count={talk.resends} stopError={reply.stopError} onRetry={actions.retry} />}
        onAnswer={onAnswer}
      />
    </ApprovalAnswererContext.Provider>
  );
}

export function LivePostRow({ agent, post, onAnswer }: { agent: AgentFace; post: LivePost; onAnswer: Answer }): ReactNode {
  return <AgentReply agent={agent} since={post.since} parts={post.parts} live={!post.done} settled={post.done} state={post.state} error={null} onAnswer={onAnswer} />;
}

const NOT_SENT = 'The message could not be sent now.';
const UNDER_TEXT = { left: AVATAR_SIZE.row + 10 };

export function SendNowRow({ ask, own }: { ask: NowAsk; own: boolean }): ReactNode {
  const { busy, error, run } = useAction();
  const [tried, setTried] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const { message } = ask;
  if (sent === message) return null;
  const press = (): void => {
    if (busy) return;
    setTried(message);
    run(async () => {
      await sendNow(ask);
      setSent(message);
    }, NOT_SENT);
  };
  return (
    <Column gap={6} align={own ? 'end' : 'start'} padding={own ? 0 : UNDER_TEXT}>
      <Row>
        <Button color="secondary" size="sm" label="Send now" loading={busy} disabled={busy} onPress={press} />
      </Row>
      {error === null || tried !== message ? null : <Text size="sm" color="danger">{error}</Text>}
    </Column>
  );
}
