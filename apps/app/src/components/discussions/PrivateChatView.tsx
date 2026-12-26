import { Fragment, type ReactNode, useEffect, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart, SentModel } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Icon } from '../Icon.js';
import { InBar, useBar } from '../shell/TopBar.js';
import { underTip } from '../shell/RailTip.js';
import { RoundButton } from '../ui/RoundButton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { AgentClosedContext } from './AgentClosed.js';
import { ChatFileContext } from './ChatFiles.js';
import type { FileSource } from './chat-file-read.js';
import { threadRows, type AgentFace } from './ChatMessages.js';
import { ApprovalAnswererContext, WorkerStatesContext, type WorkerStates } from './ChatParts.js';
import { ChatScroll } from './ChatScroll.js';
import { BELOW_BAR, TopFrame, faceOf, useFill } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { FeedColumn } from './FeedColumn.js';
import { ChatGallery } from './ImageViewer.js';
import { LivePostRow, LiveReplyRow } from './LiveRows.js';
import { useSentModel } from './ModelPicker.js';
import { QuestionDock } from './QuestionCard.js';
import { ChatBoxContext } from './ServerApproval.js';
import type { AnsweredBy } from '../../lib/chat-answered.js';
import { postAnswerer } from '../../lib/chat-askers.js';
import { modelFor } from '../../lib/chat-choice.js';
import { effortFor } from '../../lib/chat-effort.js';
import { fileMaxOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { chatGate, skillsSourceOf, useSkillLinks, type ChatGate } from '../../lib/chat-queries.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { dockState } from '../../lib/chat-turn.js';
import { latestWorkerParts } from '../../lib/chat-workers.js';
import { useIsTouch } from '../../lib/media.js';
import { usePrivateChat, type PrivateChatSession, type PrivateChatState } from '../../lib/private-chat.js';
import { holdsSkillStep, SkillLinksContext } from '../../lib/skill-links.js';
import { NO_SHRINK, SHRINK, WEB } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const NO_PARTS: ChatPart[] = [];
const NO_WORKERS: LiveWorker[] = [];
const NO_GUESTS: readonly string[] = [];
const NO_PROVIDERS: ReadonlyMap<string, string> = new Map();
const NO_ANSWERED: ReadonlyMap<string, AnsweredBy> = new Map();

const styles = StyleSheet.create({
  banner: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12 },
});

function PrivateTop({ agent, onLeave }: { agent: AgentFace; onLeave: () => void }): ReactNode {
  const palette = useKitPalette();
  const bar = useBar();
  const title = (
    <Row align="center" gap={8} style={SHRINK}>
      <Icon name="ghost" size={ICON_SIZE.sm} color={palette.text} />
      <Text size="lg" fontWeight="semibold" numberOfLines={1} style={SHRINK}>Private chat</Text>
      <Text size="sm" color="secondary" numberOfLines={1} style={NO_SHRINK}>{agent.name}</Text>
    </Row>
  );
  const action = <RoundButton ghost label="Leave private chat" icon="close" tip={underTip('Leave private chat')} onPress={onLeave} />;
  if (bar !== null) return <InBar title={title} action={action} />;
  return <TopFrame title={title} action={action} />;
}

function PrivateBanner(): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={8} background={palette.inputBg} style={styles.banner}>
      <Icon name="ghost" size={ICON_SIZE.sm} color={palette.sub} />
      <Text size="sm" color="secondary" style={SHRINK}>
        This chat clears when you leave and isn’t saved in Metro history. Memory is read-only. Tools and model providers may retain data.
      </Text>
    </Row>
  );
}

interface PrivateDockProps {
  agentId: string;
  agent: AgentFace;
  state: PrivateChatState;
  gate: ChatGate;
  above: ReactNode;
  onSend: (text: string, files?: readonly PickedFile[], model?: SentModel | null) => Promise<void>;
}

function PrivateDock({ agentId, agent, state, gate, above, onSend }: PrivateDockProps): ReactNode {
  const me = activeAccount()?.user.id ?? null;
  const { talk, effort, setEffort, model, setModel } = state;
  const { reply, watched, queue, status } = talk;
  const { waiting, stoppable } = dockState(reply.live, watched, queue, false);
  const source = { agent: agentId, host: talk.host };
  const pickedModel = modelFor(status, model);
  const pickedEffort = effortFor(status, effort);
  const sentWith = useSentModel(source, pickedModel);
  const touch = useIsTouch();
  return (
    <Composer
      placeholder={`Ask ${agent.name} privately`}
      waiting={waiting}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      blockedElsewhere={!touch}
      docked
      above={above}
      autoFocus={WEB}
      attach={filesAllowed(status)}
      fileMax={fileMaxOf(status)}
      history={ownTexts(talk.shown.messages, me)}
      skillsOf={skillsSourceOf(agentId, gate)}
      onSend={(text, files) => onSend(text, files, sentWith)}
      onStop={stoppable ? reply.stop : undefined}
      stopping={reply.stopping}
      footer={<ChatControls agent={agentId} host={talk.host} status={status} effort={pickedEffort} onEffort={setEffort} model={pickedModel} onModel={setModel} />}
    />
  );
}

export function PrivateChatView({ session, onClose }: { session: PrivateChatSession; onClose: () => void }): ReactNode {
  const state = usePrivateChat(session);
  const { talk, messages, people, ticket, renewTicket, close } = state;
  const agent = useMemo(() => faceOf(session.server, session.server.id), [session.server]);
  const gate = chatGate(session.server, talk.status);
  const closed = gate.kind === 'closed' ? gate.why : null;
  const me = activeAccount()?.user.id ?? null;
  const fill = useFill();
  useDocumentTitle('Private chat');

  const box = useMemo(
    () => ({ host: talk.host, agent: session.server.id, live: talk.status?.state === 'live', decide: talk.actions.decide }),
    [talk.host, session.server.id, talk.status?.state, talk.actions.decide],
  );
  const fileSource = useMemo<FileSource>(
    () => ({ host: talk.host, chat: session.chat, ticket, renew: () => renewTicket() }),
    [talk.host, session.chat, ticket, renewTicket],
  );
  const workerStates = useMemo<WorkerStates>(() => {
    const running = talk.live.view?.workers ?? NO_WORKERS;
    const parts = talk.watched ? talk.reply.live.parts : NO_PARTS;
    return { parts: latestWorkerParts(messages, parts), running: new Map(running.map((w) => [w.id, w])) };
  }, [messages, talk.live.view, talk.watched, talk.reply.live.parts]);
  const skills = useSkillLinks(session.server.id, messages, holdsSkillStep(talk.reply.live.parts) || holdsSkillStep(talk.post?.parts ?? []));
  const live = talk.watched ? <LiveReplyRow key="live" agent={agent} talk={talk} people={people} guests={NO_GUESTS} outside={false} onAnswer={talk.actions.answer} /> : null;
  const rows = threadRows({ messages, keyOf: talk.shown.keyOf, people, me, agent, live, liveAfter: talk.liveAfter, onAnswer: talk.actions.answer, providers: NO_PROVIDERS, answeredBy: NO_ANSWERED });
  const allRows = talk.post === null ? rows : [...rows, <LivePostRow key="post" agent={agent} post={talk.post} onAnswer={talk.actions.answerPost} />];
  const questions = <QuestionDock talk={talk} people={people} guests={NO_GUESTS} onReply={talk.actions.answer} onPost={talk.actions.answerPost} />;
  const leave = (): void => {
    close();
    onClose();
  };
  useEffect(() => {
    if (!WEB || typeof window === 'undefined') return;
    window.addEventListener('pagehide', onClose);
    return () => { window.removeEventListener('pagehide', onClose); };
  }, [onClose]);

  return (
    <ChatBoxContext.Provider value={box}>
      <ChatFileContext.Provider value={fileSource}>
        <WorkerStatesContext.Provider value={workerStates}>
          <SkillLinksContext.Provider value={skills}>
            <ApprovalAnswererContext.Provider value={postAnswerer(talk)}>
              <AgentClosedContext.Provider value={closed}>
                <ChatGallery talk={talk}>
                  <Column weight={1} style={fill}>
                    <PrivateTop agent={agent} onLeave={leave} />
                    <Column weight={1} minWidth={0} style={BELOW_BAR}>
                      <Fragment>
                        <ChatScroll follow>
                          <FeedColumn>
                            <PrivateBanner />
                            {allRows}
                          </FeedColumn>
                        </ChatScroll>
                        <PrivateDock agentId={session.server.id} agent={agent} state={state} gate={gate} above={questions} onSend={talk.actions.send} />
                      </Fragment>
                    </Column>
                  </Column>
                </ChatGallery>
              </AgentClosedContext.Provider>
            </ApprovalAnswererContext.Provider>
          </SkillLinksContext.Provider>
        </WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}
