import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPage } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { budgetHold } from '../../lib/chat-budget.js';
import { stopChannel } from '../../lib/chat-channel-send.js';
import { asksIn, namesWords, workingAgents, workingWords } from '../../lib/chat-channel-view.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import { fileMaxOf, filesAllowed } from '../../lib/chat-files.js';
import { READ_ONLY } from '../../lib/chat-gate.js';
import { useSiblingChats } from '../../lib/chat-link-choices.js';
import { skillsSourceOf, useReachableGate, type ChatGate } from '../../lib/chat-queries.js';
import { ownTexts } from '../../lib/chat-recall.js';
import type { Directory, Replying } from '../../lib/chat-room.js';
import { useIsTouch } from '../../lib/media.js';
import type { MentionChoice } from '../../lib/mention-menu.js';
import { GROW, SHRINK, WEB } from '../../lib/style.js';
import { useAction } from '../../lib/use-action.js';
import type { Channel } from '../../lib/use-channel.js';
import { RoundButton } from '../ui/RoundButton.js';
import { ActivityDot } from './ActivityDot.js';
import { TalkBox } from './AgentBox.js';
import { Composer } from './Composer.js';
import { QuestionDock } from './QuestionCard.js';

const OPEN: ChatGate = { kind: 'open' };
const BAR_HEIGHT = 36;

function StopAll({ chat }: { chat: string }): ReactNode {
  const client = useQueryClient();
  const { busy, error, run } = useAction();
  const stop = (): void => { run(() => stopChannel(client, chat), 'The agents could not be stopped.'); };
  return (
    <Row align="center" gap={10}>
      {error === null ? null : <Text size="sm" color="danger">{error}</Text>}
      <Button color="secondary" size="sm" label="Stop all" loading={busy} disabled={busy} onPress={stop} />
    </Row>
  );
}

function BudgetBar({ page, reads }: { page: ChatPage; reads: boolean }): ReactNode {
  const hold = reads || page.channel === null ? null : budgetHold(page.channel.budget);
  return hold === null ? null : (
    <Row align="center" minHeight={BAR_HEIGHT} padding={{ x: 6, bottom: 8 }}>
      <Text size="sm" color="secondary" style={SHRINK}>{hold}</Text>
    </Row>
  );
}

function WorkingBar({ page, names, reads }: { page: ChatPage; names: string[]; reads: boolean }): ReactNode {
  if (names.length === 0) return <BudgetBar page={page} reads={reads} />;
  return (
    <Row align="center" gap={10} minHeight={BAR_HEIGHT} padding={{ x: 6, bottom: 8 }}>
      <ActivityDot activity="working" />
      <Text size="sm" color="secondary" numberOfLines={1} style={GROW} accessibilityLiveRegion="polite">{workingWords(names)}</Text>
      {reads ? null : <StopAll chat={page.chat.id} />}
    </Row>
  );
}

function ReplyChip({ name, onClose }: { name: string; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row padding={{ bottom: 8 }}>
      <Row align="center" gap={6} radius="sm" padding={{ left: 14, right: 6, y: 4 }} background={palette.border} style={SHRINK}>
        <Text size="sm" color="secondary" numberOfLines={1} style={SHRINK}>{`Replying to ${name}`}</Text>
        <RoundButton ghost label="Cancel reply" icon="close" onPress={onClose} />
      </Row>
    </Row>
  );
}

function Replies({ to, face, onClose }: { to: Replying | null; face: Directory['face']; onClose: () => void }): ReactNode {
  return to === null ? null : <ReplyChip name={face(to.agent).name} onClose={onClose} />;
}

function Question({ page, channel }: { page: ChatPage; channel: Channel }): ReactNode {
  const asking = channel.talks.find(({ talk }) => asksIn(talk));
  if (asking === undefined) return null;
  const { actions } = asking.talk;
  return (
    <TalkBox chat={page.chat.id} talk={asking}>
      <QuestionDock talk={asking.talk} people={page.people} guests={page.chat.guests.map((guest) => guest.id)} onReply={actions.answer} onPost={actions.answerPost} />
    </TalkBox>
  );
}

interface DockProps {
  page: ChatPage;
  channel: Channel;
  directory: Directory;
  people: readonly MentionChoice[];
  notice: ReactNode;
}

export function ChannelDock({ page, channel, directory: { face }, people, notice }: DockProps): ReactNode {
  const { chat } = page;
  const { talk, talks, sender } = channel;
  const { status, reads } = talk;
  const me = activeAccount()?.user.id ?? null;
  const touch = useIsTouch();
  const palette = useKitPalette();
  const gate = useReachableGate(reads ? READ_ONLY : OPEN);
  const chats = useSiblingChats(chat.agent, chat.tags.project, chat.id);
  const nameOf = (agent: string): string => face(agent).name;
  const above = (
    <Column background={palette.bg}>
      {notice}
      <WorkingBar page={page} names={workingAgents(page, talks).map(nameOf)} reads={reads} />
      <Question page={page} channel={channel} />
      <Replies to={sender.replying} face={face} onClose={() => { sender.reply(null); }} />
    </Column>
  );
  return (
    <Composer
      placeholder={`Message ${namesWords(chat.agents.map(nameOf))}`}
      waiting={false}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      blockedElsewhere={!reads && !touch}
      docked
      above={above}
      autoFocus={WEB}
      attach={!reads && filesAllowed(status)}
      fileMax={fileMaxOf(status)}
      history={ownTexts(talk.shown.messages, me)}
      draft={{ read: () => draftOf(me, chat.id), keep: (text) => { keepDraft(me, chat.id, text); } }}
      skillsOf={reads ? null : skillsSourceOf(chat.agent, gate)}
      mentionsOf={people}
      chatsOf={reads ? undefined : chats}
      onSend={sender.send}
      sendWhileAnswering
    />
  );
}
