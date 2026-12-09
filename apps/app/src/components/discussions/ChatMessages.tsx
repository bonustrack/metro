import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart, ReplyState } from '@metro-labs/core/chat';
import { personName, type ChatMessage, type ChatPerson } from '@metro-labs/client/api/chats';
import { AgentAvatar } from '../AgentAvatar.js';
import { ActivityDot } from './ActivityDot.js';
import { EventLine } from './EventLine.js';
import { MessageFiles } from './ChatFiles.js';
import { PartView, type Answer } from './ChatParts.js';
import { isOutgoing } from '../../lib/chat-outbox.js';
import { answeredIds, dayBreaks } from '../../lib/chat-order.js';
import { dayWords, eventWords, personOf, replyText, timeOf, tookWords } from '../../lib/chat-words.js';
import { copyText } from '../../lib/clipboard.js';
import { logError } from '../../lib/log.js';
import { Icon } from '../Icon.js';
import { topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { AVATAR_SIZE, ICON_SIZE, MESSAGE_LINE } from '../ui/sizes.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { WEB } from '../../lib/style.js';

export interface AgentFace {
  name: string;
  seed: string;
  avatar: string | null;
}

const SENDING_OPACITY = 0.5;
const FOOTER_ROOM = 28;

const styles = StyleSheet.create({
  sending: { opacity: SENDING_OPACITY, pointerEvents: 'none' },
  hidden: { opacity: 0, pointerEvents: 'none' },
  text: { lineHeight: MESSAGE_LINE },
  own: { maxWidth: '85%', alignSelf: 'flex-end' },
  ownTime: { position: 'absolute', right: 4, top: '100%', paddingTop: 2 },
  footer: { position: 'absolute', left: 0, top: '100%', paddingTop: 8 },
  footerZone: { paddingBottom: FOOTER_ROOM, marginBottom: -FOOTER_ROOM },
});

const HOVER_ONLY = WEB && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;

interface UserMessageProps {
  message: ChatMessage;
  author: ChatPerson | undefined;
  answered: boolean;
}

function MessageText({ text }: { text: string | null }): ReactNode {
  if (text === null) return <Text size="lg" color="secondary">This message could not be read.</Text>;
  return text === '' ? null : <Text size="lg" selectable style={styles.text}>{text}</Text>;
}

function OwnMessage({ message, answered }: Omit<UserMessageProps, 'author'>): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const sending = isOutgoing(message.id);
  return (
    <View style={styles.own} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <Column radius="lg" gap={8} padding={{ x: 16, y: 10 }} background={palette.border} style={sending ? styles.sending : undefined}>
        <MessageText text={message.text} />
        <MessageFiles message={message.id} files={message.files} settled={answered} />
      </Column>
      <View style={[styles.ownTime, HOVER_ONLY && !hovered && !sending ? styles.hidden : null]}>
        <Text size="3xs" color="secondary">{sending ? 'Sending' : timeOf(message.at)}</Text>
      </View>
    </View>
  );
}

function UserMessage({ message, author, answered }: UserMessageProps): ReactNode {
  const sending = isOutgoing(message.id);
  return (
    <Row align="start" gap={10}>
      <AgentAvatar seed={author?.id ?? 'member'} src={author?.picture ?? null} size={AVATAR_SIZE.row} />
      <Column weight={1} minWidth={0} gap={2} style={sending ? styles.sending : undefined}>
        <Row align="center" gap={8}>
          <Text size="sm" fontWeight="semibold" numberOfLines={1}>{personName(author)}</Text>
          <Text size="3xs" color="secondary">{sending ? 'Sending' : timeOf(message.at)}</Text>
        </Row>
        <MessageText text={message.text} />
        <MessageFiles message={message.id} files={message.files} settled={answered} />
      </Column>
    </Row>
  );
}

const STATE_WORDS: Partial<Record<ReplyState, string>> = { stopped: 'Stopped.', error: 'The agent could not finish this reply.' };

function ReplyEnd({ state, error }: { state: ReplyState | null; error: string | null }): ReactNode {
  const technical = useTechnicalDetails();
  const words = state === null ? undefined : STATE_WORDS[state];
  if (words === undefined) return null;
  return (
    <Column gap={4}>
      <Text size="sm" color={state === 'error' ? 'danger' : 'secondary'}>{words}</Text>
      {technical && error !== null ? <Text size="xs" color="secondary" selectable>{error}</Text> : null}
    </Column>
  );
}

function CopyReply({ text }: { text: string }): ReactNode {
  const palette = useKitPalette();
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    copyText(text)
      .then((done) => {
        setCopied(done);
        setTimeout(() => { setCopied(false); }, 1_500);
      })
      .catch(logError('chat copy'));
  };
  const tip = topTip(copied ? 'Copied' : 'Copy');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copied ? 'Copied' : 'Copy reply'} hitSlop={8} onPress={copy} onHoverIn={tip.onHoverIn} onHoverOut={tip.onHoverOut}>
      <Icon name={copied ? 'check' : 'copy'} size={ICON_SIZE.sm} color={palette.sub} />
    </Pressable>
  );
}

function ReplyFooter({ text, took }: { text: string; took: number | null }): ReactNode {
  if (text === '' && took === null) return null;
  return (
    <Row align="center" gap={14}>
      {text === '' ? null : <CopyReply text={text} />}
      {took === null ? null : <Text size="xs" color="secondary">{tookWords(took)}</Text>}
    </Row>
  );
}

const TICK_MS = 1000;

function useElapsed(since: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return undefined;
    const timer = setInterval(() => { setNow(Date.now()); }, TICK_MS);
    return () => { clearInterval(timer); };
  }, [since]);
  return since === null ? null : Math.max(0, now - since);
}

export function LiveMark({ since }: { since: number | null }): ReactNode {
  const elapsed = useElapsed(since);
  return (
    <Row align="center" gap={8}>
      <ActivityDot activity="working" />
      {elapsed === null ? null : <Text size="xs" color="secondary">{tookWords(elapsed)}</Text>}
    </Row>
  );
}

interface ReplyProps {
  agent: AgentFace;
  at?: number;
  since?: number | null;
  parts: ChatPart[];
  live: boolean;
  settled: boolean;
  state: ReplyState | null;
  error: string | null;
  note?: ReactNode;
  footer?: ReactNode;
  onAnswer: Answer;
}

export function AgentReply({ agent, at, since = null, parts, live, settled, state, error, note, footer, onAnswer }: ReplyProps): ReactNode {
  const [hovered, hover] = useHover();
  return (
    <View style={footer === undefined ? undefined : styles.footerZone} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <Row align="start" gap={10}>
        <AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} />
        <Column weight={1} minWidth={0} gap={2}>
          <Row align="center" gap={8}>
            <Text size="sm" fontWeight="semibold">{agent.name}</Text>
            {at === undefined ? null : <Text size="3xs" color="secondary">{timeOf(at)}</Text>}
          </Row>
          <Column gap={12}>
            {parts.map((part, index) => (
              <PartView key={`${part.type}-${String(index)}`} part={part} live={live} settled={settled} onAnswer={onAnswer} />
            ))}
            {live ? <LiveMark since={since} /> : null}
            <ReplyEnd state={settled ? state : null} error={error} />
            {note}
            {footer === undefined ? null : <View style={[styles.footer, HOVER_ONLY && !hovered ? styles.hidden : null]}>{footer}</View>}
          </Column>
        </Column>
      </Row>
    </View>
  );
}

interface RowProps {
  message: ChatMessage;
  people: ChatPerson[];
  me: string | null;
  agent: AgentFace;
  answered: boolean;
  onAnswer: Answer;
}

function MessageRow({ message, people, me, agent, answered, onAnswer }: RowProps): ReactNode {
  if (message.role === 'event') return <EventLine words={eventWords(message, people, me, agent.name)} />;
  if (message.role !== 'user') return <StoredReply message={message} agent={agent} onAnswer={onAnswer} />;
  if (me !== null && message.author === me) return <OwnMessage message={message} answered={answered} />;
  return <UserMessage message={message} author={personOf(people, message.author)} answered={answered} />;
}

interface ThreadProps {
  messages: ChatMessage[];
  keyOf: (id: string) => string;
  people: ChatPerson[];
  me: string | null;
  agent: AgentFace;
  live: ReactNode;
  liveAfter: string | null;
  onAnswer: Answer;
}

function DayLine({ at }: { at: number }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={10}>
      <Column weight={1} height={1} background={palette.border} />
      <Text size="3xs" color="secondary">{dayWords(at)}</Text>
      <Column weight={1} height={1} background={palette.border} />
    </Row>
  );
}

export function Thread({ messages, keyOf, people, me, agent, live, liveAfter, onAnswer }: ThreadProps): ReactNode {
  const answered = answeredIds(messages);
  const breaks = dayBreaks(messages);
  const placed = liveAfter !== null && messages.some((m) => m.id === liveAfter);
  const liveRow = <Fragment key="live">{live}</Fragment>;
  const rows: ReactNode[] = [];
  for (const message of messages) {
    const key = keyOf(message.id);
    if (breaks.has(message.id)) rows.push(<DayLine key={`day:${key}`} at={message.at} />);
    rows.push(<MessageRow key={key} message={message} people={people} me={me} agent={agent} answered={answered.has(message.id)} onAnswer={onAnswer} />);
    if (placed && message.id === liveAfter) rows.push(liveRow);
  }
  if (!placed) rows.push(liveRow);
  return rows;
}

function StoredReply({ message, agent, onAnswer }: { message: ChatMessage; agent: AgentFace; onAnswer: Answer }): ReactNode {
  const parts = message.reply?.parts ?? [];
  const footer = <ReplyFooter text={replyText(parts)} took={message.reply?.ms ?? null} />;
  return <AgentReply agent={agent} at={message.at} parts={parts} live={false} settled state={message.reply?.state ?? null} error={message.reply?.error ?? null} footer={footer} onAnswer={onAnswer} />;
}
