import { memo, type ReactElement, type ReactNode, useContext } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import type { ChatPart, ReplyState } from '@metro-labs/core/chat';
import { personName, type ChatMessage, type ChatPerson } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { AgentBox } from './AgentBox.js';
import { AgentMark } from './AgentClosed.js';
import { AnsweredLine } from './AnsweredLine.js';
import { CopyMark } from '../CopyMark.js';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { LiveMark } from './ActivityDot.js';
import { EventLine } from './EventLine.js';
import { ModelSwitchLine, type ModelProviders, type SwitchAuthor } from './ModelSwitchLine.js';
import { MessageFiles } from './ChatFiles.js';
import { ReplyParts, type Answer } from './ChatParts.js';
import { MessageMenu } from './MessageMenu.js';
import type { AnsweredBy } from '../../lib/chat-answered.js';
import type { Face } from '../../lib/chat-room.js';
import type { ThreadRoom } from '../../lib/chat-channel-view.js';
import { isOutgoing } from '../../lib/chat-outbox.js';
import { answeredIds, dayBreaks, joinedNext, modelSwitches, replyWaits } from '../../lib/chat-order.js';
import { shownText } from '../../lib/chat-link-text.js';
import { isOwn } from '../../lib/chat-recall.js';
import { mentionMarkdown } from '../../lib/mention-menu.js';
import { MentionPeopleContext } from '../../lib/mention-people.js';
import { skillMarkdown, skillOfHref, SkillLinksContext } from '../../lib/skill-links.js';
import { dayWords, errorWords, eventWords, personOf, replyText, timeOf, tookWords, withoutError } from '../../lib/chat-words.js';
import { allSides } from '../ui/edges.js';
import { AVATAR_SIZE, ICON_SIZE, MESSAGE_LINE } from '../ui/sizes.js';
import { SHRINK } from '../../lib/style.js';

export type AgentFace = Face;

const SENDING_OPACITY = 0.5;

const styles = StyleSheet.create({
  sending: { opacity: SENDING_OPACITY, pointerEvents: 'none' },
  own: { maxWidth: '85%', alignSelf: 'flex-end' },
});

interface UserMessageProps {
  message: ChatMessage;
  author: ChatPerson | undefined;
  answered: boolean;
  to: string | undefined;
}

function skillPage(href: string): string | null {
  const id = skillOfHref(href);
  return id === null ? null : routeHash({ kind: 'org-skill', id });
}

function MessageText({ message, codeBackground }: { message: ChatMessage; codeBackground?: string }): ReactNode {
  const palette = useKitPalette();
  const people = useContext(MentionPeopleContext);
  const skills = useContext(SkillLinksContext);
  const { text } = message;
  if (text === null) return <Text size="lg" color="secondary">This message could not be read.</Text>;
  if (text.trim() === '') return null;
  const shown = mentionMarkdown(skillMarkdown(text, skills), message.mentions ?? people);
  return <MarkdownBlock text={shown} size={FONT_SIZE.lg} lineHeight={MESSAGE_LINE} color={palette.link} linkImages codeBackground={codeBackground} resolveLink={skills.size === 0 ? undefined : skillPage} />;
}

function ReplyLine({ to }: { to: string | undefined }): ReactNode {
  return to === undefined ? null : <Text size="3xs" color="secondary" numberOfLines={1}>{`Replying to ${to}`}</Text>;
}

function OwnMessage({ message, answered, to }: Omit<UserMessageProps, 'author'>): ReactNode {
  const palette = useKitPalette();
  const sending = isOutgoing(message.id);
  return (
    <MessageMenu message={message.id} text={message.text} style={styles.own}>
      <Column radius="lg" gap={8} padding={{ x: 16, y: 10 }} background={palette.border} style={sending ? styles.sending : undefined}>
        <Column gap={2}>
          <Text size="3xs" color="secondary">{sending ? 'Sending' : timeOf(message.at)}</Text>
          <ReplyLine to={to} />
          <MessageText message={message} codeBackground={palette.bg} />
        </Column>
        <MessageFiles message={message.id} files={message.files} settled={answered} />
      </Column>
    </MessageMenu>
  );
}

function UserMessage({ message, author, answered, to }: UserMessageProps): ReactNode {
  const sending = isOutgoing(message.id);
  return (
    <MessageMenu message={message.id} text={message.text}>
      <Row align="start" gap={10}>
        <AgentAvatar seed={author?.id ?? 'member'} src={author?.picture ?? null} size={AVATAR_SIZE.row} />
        <Column weight={1} minWidth={0} gap={2} style={sending ? styles.sending : undefined}>
          <Row align="center" gap={8}>
            <Text size="sm" fontWeight="semibold" numberOfLines={1}>{personName(author)}</Text>
            <Text size="3xs" color="secondary">{sending ? 'Sending' : timeOf(message.at)}</Text>
          </Row>
          <ReplyLine to={to} />
          <MessageText message={message} />
          <MessageFiles message={message.id} files={message.files} settled={answered} />
        </Column>
      </Row>
    </MessageMenu>
  );
}

const FAILED = 'The agent could not finish this reply';

function ReplyError({ error }: { error: string | null }): ReactNode {
  const palette = useKitPalette();
  const words = error === null ? '' : errorWords(error).trim();
  const detail = words === '' || words.replace(/\.$/, '') === FAILED ? null : words;
  return (
    <Column radius={12} border={allSides(palette.border)} padding={14} gap={6} background={palette.inputBg}>
      <Row align="center" gap={8}>
        <Icon name="exclamationCircle" size={ICON_SIZE.sm} color={palette.danger} />
        <Text size="md" fontWeight="semibold" color="danger" style={SHRINK}>{FAILED}</Text>
      </Row>
      {detail === null ? null : <Text size="sm" color="secondary" selectable>{detail}</Text>}
    </Column>
  );
}

function ReplyEnd({ state, error }: { state: ReplyState | null; error: string | null }): ReactNode {
  if (state === 'error') return <ReplyError error={error} />;
  if (state !== 'stopped') return null;
  return (
    <Column gap={4}>
      <Text size="sm" color="secondary">Stopped.</Text>
      {error !== null ? <Text size="xs" color="secondary" selectable>{errorWords(error)}</Text> : null}
    </Column>
  );
}

const shownParts = (parts: readonly ChatPart[], settled: boolean, state: ReplyState | null, error: string | null): readonly ChatPart[] => (settled && state === 'error' ? withoutError(parts, error) : parts);

function ReplyFooter({ text, took }: { text: string; took: number | null }): ReactNode {
  if (text === '' && took === null) return null;
  return (
    <Row align="center" gap={14} padding={{ top: 8 }}>
      {text === '' ? null : <CopyMark text={text} label="Copy reply" />}
      {took === null ? null : <Text size="xs" color="secondary">{tookWords(took)}</Text>}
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
  face?: ReactNode;
  label?: string;
  onAnswer: Answer;
}

export const CARD_LEAD = 6;
export const PARTS_GAP = 12;

const leadsWithCard = (parts: readonly ChatPart[]): boolean => {
  const first = parts.find((part) => part.type !== 'text' || part.text.trim() !== '');
  return first !== undefined && (first.type !== 'text' || first.note === true || first.notice === true);
};

function ReplyHead({ agent, at, label }: Pick<ReplyProps, 'agent' | 'at' | 'label'>): ReactNode {
  const words = [at === undefined ? null : timeOf(at), label ?? null].filter((word): word is string => word !== null && word !== '').join(' · ');
  return (
    <Row align="center" gap={8}>
      <Text size="sm" fontWeight="semibold">{agent.name}</Text>
      {words === '' ? null : <Text size="3xs" color="secondary">{words}</Text>}
    </Row>
  );
}

export function AgentReply({ agent, at, since = null, parts, live, settled, state, error, note, footer, face, label, onAnswer }: ReplyProps): ReactNode {
  return (
    <Row align="start" gap={10}>
      {face ?? <AgentMark><AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} /></AgentMark>}
      <Column weight={1} minWidth={0} gap={2}>
        <ReplyHead agent={agent} at={at} label={label} />
        <Column gap={PARTS_GAP} padding={{ top: leadsWithCard(parts) ? CARD_LEAD : 0 }}>
          <ReplyParts parts={shownParts(parts, settled, state, error)} live={live} settled={settled} onAnswer={onAnswer} />
          {live ? <LiveMark since={since} /> : null}
          <ReplyEnd state={settled ? state : null} error={error} />
          {note}
        </Column>
        {footer}
      </Column>
    </Row>
  );
}

interface RowProps {
  message: ChatMessage;
  people: ChatPerson[];
  me: string | null;
  agent: AgentFace;
  answered: boolean;
  answeredBy: AnsweredBy | undefined;
  waited: number | undefined;
  box?: string;
  to?: string;
  onAnswer: Answer;
}

const agentFace = (agent: AgentFace): SwitchAuthor => ({ seed: agent.seed, picture: agent.avatar, name: agent.name });

function faceOf(message: ChatMessage, people: ChatPerson[], agent: AgentFace): SwitchAuthor {
  if (message.author === null || message.via !== undefined) return agentFace(agent);
  const author = personOf(people, message.author);
  return { seed: author?.id ?? 'member', picture: author?.picture ?? null, name: personName(author) };
}

function LinkWords({ text }: { text: string }): ReactNode {
  const palette = useKitPalette();
  return <MarkdownBlock text={text} size={FONT_SIZE.lg} lineHeight={MESSAGE_LINE} color={palette.text} />;
}

function ViaMessage({ message, via, agent }: { message: ChatMessage; via: string; agent: AgentFace }): ReactNode {
  return (
    <MessageMenu message={message.id} text={message.text}>
      <EventLine {...agentFace(agent)} time={timeOf(message.at)} words={`From ${shownText(via)}: ${message.text ?? ''}`}>
        <Column gap={4}>
          <LinkWords text={`From ${via}`} />
          <MessageText message={message} />
        </Column>
      </EventLine>
    </MessageMenu>
  );
}

function ChatEvent({ message, people, me, agent }: Pick<RowProps, 'message' | 'people' | 'me' | 'agent'>): ReactNode {
  const { event } = message;
  if (event?.kind === 'wrote') return <EventLine {...agentFace(agent)} time={timeOf(message.at)} words={eventWords(event, people, me)}><LinkWords text={`wrote to ${event.to}`} /></EventLine>;
  return <EventLine {...faceOf(message, people, agent)} time={timeOf(message.at)} words={eventWords(message.event, people, me)} />;
}

const MessageRow = memo(function MessageRow({ message, people, me, agent, answered, answeredBy, waited, box, to, onAnswer }: RowProps): ReactNode {
  if (message.role === 'event') return <ChatEvent message={message} people={people} me={me} agent={agent} />;
  if (message.role !== 'user') {
    const reply = <StoredReply message={message} agent={agent} answeredBy={answeredBy} waited={waited} onAnswer={onAnswer} />;
    return box === undefined ? reply : <AgentBox agent={box}>{reply}</AgentBox>;
  }
  if (message.via !== undefined) return <ViaMessage message={message} via={message.via} agent={agent} />;
  if (isOwn(message, me)) return <OwnMessage message={message} answered={answered} to={to} />;
  return <UserMessage message={message} author={personOf(people, message.author)} answered={answered} to={to} />;
});

interface ThreadProps {
  messages: ChatMessage[];
  keyOf: (id: string) => string;
  people: ChatPerson[];
  me: string | null;
  agent: AgentFace;
  room?: ThreadRoom;
  live: ReactElement | null;
  liveAfter: string | null;
  waiting?: (message: ChatMessage) => ReactElement | null;
  onAnswer: Answer;
  providers: ModelProviders;
  answeredBy?: ReadonlyMap<string, AnsweredBy>;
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

const placedAfter = (messages: readonly ChatMessage[], liveAfter: string | null): string | null => (liveAfter !== null && messages.some((m) => m.id === liveAfter) ? liveAfter : null);

const WAITING_GAP = 8;

function withWaiting(row: ReactElement, waiting: ThreadProps['waiting'], message: ChatMessage, key: string): ReactElement {
  const under = waiting?.(message) ?? null;
  return under === null ? row : <Column key={key} gap={WAITING_GAP}>{row}{under}</Column>;
}

type RoomRow = Pick<RowProps, 'agent' | 'answered' | 'box' | 'to'>;

function roomRow(message: ChatMessage, room: ThreadRoom): RoomRow {
  const box = room.agentOf(message);
  return { agent: room.face(box), answered: room.settled(message), box, to: room.to(message) };
}

export function threadRows({ messages, keyOf, people, me, agent, room, live, liveAfter, waiting, onAnswer, providers, answeredBy }: ThreadProps): ReactElement[] {
  const answered = answeredIds(messages);
  const shown = messages.filter((message) => !joinedNext(message));
  const breaks = dayBreaks(shown);
  const switches = modelSwitches(messages);
  const waits = replyWaits(messages);
  const after = placedAfter(shown, liveAfter);
  const rows: ReactElement[] = [];
  for (const message of shown) {
    const key = keyOf(message.id);
    if (breaks.has(message.id)) rows.push(<DayLine key={`day:${key}`} at={message.at} />);
    const model = switches.get(message.id);
    if (model !== undefined) rows.push(<ModelSwitchLine key={`model:${key}`} from={model.from} to={model.to} providers={providers} author={faceOf(message, people, agent)} time={timeOf(message.at)} />);
    const own: RoomRow = room === undefined ? { agent, answered: answered.has(message.id) } : roomRow(message, room);
    rows.push(withWaiting(<MessageRow key={key} message={message} people={people} me={me} {...own} answeredBy={answeredBy?.get(message.id)} waited={waits.get(message.id)} onAnswer={onAnswer} />, waiting, message, key));
    if (live !== null && message.id === after) rows.push(live);
  }
  if (live !== null && after === null) rows.push(live);
  return rows;
}

function storedOf(message: ChatMessage): { parts: ChatPart[]; state: ReplyState | null; error: string | null; ms: number | null } {
  const reply = message.reply;
  return { parts: reply?.parts ?? [], state: reply?.state ?? null, error: reply?.error ?? null, ms: reply?.ms ?? null };
}

function StoredReply({ message, agent, answeredBy, waited, onAnswer }: Pick<RowProps, 'message' | 'agent' | 'answeredBy' | 'waited' | 'onAnswer'>): ReactNode {
  const { parts, state, error, ms } = storedOf(message);
  const text = replyText(shownParts(parts, true, state, error));
  const footer = <ReplyFooter text={text} took={waited ?? ms} />;
  const note = answeredBy === undefined ? undefined : <AnsweredLine answered={answeredBy} />;
  return (
    <MessageMenu message={message.id} text={text} reply>
      <AgentReply agent={agent} at={message.at} parts={parts} live={false} settled state={state} error={error} note={note} footer={footer} onAnswer={onAnswer} />
    </MessageMenu>
  );
}
