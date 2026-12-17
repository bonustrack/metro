import { type ReactNode, useState } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { LivePost } from '@metro-labs/client/api/chat-turns';
import type { ChatPerson } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { LiveMark } from './ActivityDot.js';
import { AgentReply, type AgentFace } from './ChatMessages.js';
import { ApprovalAnswererContext, type Answer } from './ChatParts.js';
import { GUEST_ANSWERS, onlyAnswerer } from '../../lib/chat-askers.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { noteKind, replyGoing, type LiveTurn } from '../../lib/chat-turn.js';
import { queryError } from '../../lib/queries.js';

const unanswered = (count: number): string => (count > 1 ? 'The agent has not answered these messages.' : 'The agent has not answered this message.');

function TryAgain({ live, count, onRetry }: { live: LiveTurn; count: number; onRetry: () => Promise<void> }): ReactNode {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const retry = (): void => {
    setBusy(true);
    setFailed(null);
    onRetry()
      .catch((err: unknown) => { setFailed(queryError(err, 'The agent could not be reached.')); })
      .finally(() => { setBusy(false); });
  };
  return (
    <Column gap={10} align="start">
      <Text size="sm" color="secondary">{live.phase === 'missing' ? unanswered(count) : (live.error ?? 'The agent could not be reached.')}</Text>
      <Button color="secondary" size="sm" label="Try again" loading={busy} disabled={busy} onPress={retry} />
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
    <ApprovalAnswererContext.Provider value={outside ? GUEST_ANSWERS : onlyAnswerer(talk.asker, activeAccount()?.user.id ?? null, people, talk.status, guests)}>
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
