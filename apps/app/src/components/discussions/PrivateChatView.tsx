import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SentModel } from '@metro-labs/core/chat';
import type { ChatModelUse } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Icon } from '../Icon.js';
import { useOwnBack } from '../shell/own-back.js';
import { underTip } from '../shell/RailTip.js';
import { RoundButton } from '../ui/RoundButton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { AgentClosedContext } from './AgentClosed.js';
import { ChatFileContext } from './ChatFiles.js';
import type { FileSource } from './chat-file-read.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatLayout, feedChange, feedRows, liveOf, useWorkerStates, workerStop } from './ChatPage.js';
import { ApprovalAnswererContext, WorkerStatesContext } from './ChatParts.js';
import type { SidebarProps } from './ChatSidebar.js';
import { ChatBar, ChatsBack, CRUMB_GAP, faceOf, useSideOpen, WorkerHead } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { ChatGallery } from './ImageViewer.js';
import { useSentModel } from './ModelPicker.js';
import { QuestionDock } from './QuestionCard.js';
import { ChatBoxContext } from './ServerApproval.js';
import { useWorkerStacked, WorkerBody, WorkerStack } from './WorkerLayers.js';
import { WorkerScope } from './WorkerPath.js';
import { WorkerDock } from './WorkerView.js';
import { postAnswerer } from '../../lib/chat-askers.js';
import { modelFor } from '../../lib/chat-choice.js';
import { effortFor } from '../../lib/chat-effort.js';
import { fileMaxOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { chatGate, skillsSourceOf, useSkillLinks, type ChatGate } from '../../lib/chat-queries.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { chatView } from '../../lib/chat-scroll-kept.js';
import { dockState } from '../../lib/chat-turn.js';
import { chatTokens, modelNames } from '../../lib/chat-workers.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { usePrivateChat, type PrivateChatSession, type PrivateChatState } from '../../lib/private-chat.js';
import { holdsSkillStep, SkillLinksContext } from '../../lib/skill-links.js';
import { SHRINK, WEB } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';
import { END_PLACE, useHeldPlace } from '../../lib/use-feed-place.js';
import { HeldWorkerContext } from '../../lib/worker-nav.js';

const NO_GUESTS: readonly string[] = [];
const NO_MODELS: readonly ChatModelUse[] = [];
const PRIVATE = 'Private chat';
const LEAVE = 'Leave private chat';

const modelsOf = ({ live }: PrivateChatState['talk']): readonly ChatModelUse[] => live.view?.models ?? NO_MODELS;

const styles = StyleSheet.create({
  banner: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12 },
});

function GhostMark(): ReactNode {
  const palette = useKitPalette();
  return (
    <Row accessible accessibilityRole="image" accessibilityLabel={PRIVATE}>
      <Icon name="ghost" size={ICON_SIZE.md} color={palette.text} />
    </Row>
  );
}

function PrivateHead(): ReactNode {
  return (
    <>
      <ChatsBack />
      <Row align="center" gap={CRUMB_GAP} minWidth={0} style={SHRINK}>
        <GhostMark />
        <Text size="xl" numberOfLines={1} style={SHRINK}>{PRIVATE}</Text>
      </Row>
    </>
  );
}

interface PrivateTopProps {
  worker: boolean;
  sideOpen: boolean;
  onSide: () => void;
  onLeave: () => void;
}

function PrivateTop({ worker, sideOpen, onSide, onLeave }: PrivateTopProps): ReactNode {
  const title = worker ? <><WorkerHead chat="" /><GhostMark /></> : <PrivateHead />;
  return (
    <ChatBar title={title} sideOpen={sideOpen} onSide={onSide}>
      <RoundButton ghost label={LEAVE} icon="close" tip={underTip(LEAVE)} onPress={onLeave} />
    </ChatBar>
  );
}

function PrivateBanner(): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={8} background={palette.inputBg} style={styles.banner}>
      <Row><Icon name="ghost" size={ICON_SIZE.sm} color={palette.sub} /></Row>
      <Text size="sm" color="secondary" style={SHRINK}>
        This chat clears when you leave. Metro keeps its model and token usage, never its messages. Memory is read-only. Tools and model providers may retain data.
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
      placeholder={`Ask ${agent.name}`}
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

interface PrivateContextsProps {
  session: PrivateChatSession;
  state: PrivateChatState;
  closed: string | null;
  onWorker: (worker: string | undefined) => void;
  children: ReactNode;
}

function PrivateContexts({ session, state, closed, onWorker, children }: PrivateContextsProps): ReactNode {
  const { talk, messages, ticket, renewTicket } = state;
  const box = useMemo(
    () => ({ host: talk.host, agent: session.server.id, live: talk.status?.state === 'live', decide: talk.actions.decide }),
    [talk.host, session.server.id, talk.status?.state, talk.actions.decide],
  );
  const fileSource = useMemo<FileSource>(
    () => ({ host: talk.host, chat: session.chat, ticket, renew: () => renewTicket() }),
    [talk.host, session.chat, ticket, renewTicket],
  );
  const workerStates = useWorkerStates({ messages }, talk);
  const skills = useSkillLinks(session.server.id, messages, holdsSkillStep(talk.reply.live.parts) || holdsSkillStep(talk.post?.parts ?? []));
  return (
    <ChatBoxContext.Provider value={box}>
      <ChatFileContext.Provider value={fileSource}>
        <HeldWorkerContext.Provider value={onWorker}>
          <WorkerStatesContext.Provider value={workerStates}>
            <SkillLinksContext.Provider value={skills}>
              <ApprovalAnswererContext.Provider value={postAnswerer(talk)}>
                <AgentClosedContext.Provider value={closed}>
                  <ChatGallery talk={talk}>{children}</ChatGallery>
                </AgentClosedContext.Provider>
              </ApprovalAnswererContext.Provider>
            </SkillLinksContext.Provider>
          </WorkerStatesContext.Provider>
        </HeldWorkerContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}

export function PrivateChatView({ session, onClose }: { session: PrivateChatSession; onClose: () => void }): ReactNode {
  const state = usePrivateChat(session);
  const { talk, messages, people, ticket, close } = state;
  const { actions, workers } = talk;
  const [asked, setAsked] = useState<string>();
  const stacked = useWorkerStacked();
  const worker = stacked ? undefined : asked;
  const agent = useMemo(() => faceOf(session.server, session.server.id), [session.server]);
  const gate = chatGate(session.server, talk.status);
  const narrow = useIsNarrow();
  const [sideOpen, toggleSide] = useSideOpen(narrow, worker ?? '');
  const place = useHeldPlace(messages, talk.shown.keyOf);
  useStickToBottom(chatView('private', worker), feedChange(talk), worker === undefined ? place : END_PLACE);
  useDocumentTitle(PRIVATE);
  useOwnBack();
  const leave = (): void => {
    close();
    onClose();
  };
  useEffect(() => {
    if (!WEB || typeof window === 'undefined') return;
    window.addEventListener('pagehide', onClose);
    return () => { window.removeEventListener('pagehide', onClose); };
  }, [onClose]);

  const top = (inWorker: boolean, open: boolean, onSide: () => void): ReactNode => <PrivateTop worker={inWorker} sideOpen={open} onSide={onSide} onLeave={leave} />;
  const live = liveOf(talk);
  const stop = workerStop(talk);
  const page = { chat: { id: session.chat, guests: [] }, ticket: ticket(), people, models: [] };
  const rows = worker === undefined ? [<PrivateBanner key="private" />, ...feedRows(page, talk, agent, { reply: actions.answer, post: actions.answerPost })] : null;
  const main = worker === undefined ? null : <WorkerBody chat="" live={live} agent={agent} />;
  const questions = <QuestionDock talk={talk} people={people} guests={NO_GUESTS} onReply={actions.answer} onPost={actions.answerPost} />;
  const dock = worker === undefined ? <PrivateDock agentId={session.server.id} agent={agent} state={state} gate={gate} above={questions} onSend={actions.send} /> : <WorkerDock worker={workers.find((w) => w.id === worker)} stop={stop} />;
  const sidebar: SidebarProps = { chat: null, people, agent, workers, current: worker ?? null, stop, tokens: chatTokens(messages, workers), spend: null, models: modelsOf(talk), names: modelNames(messages) };
  return (
    <PrivateContexts session={session} state={state} closed={gate.kind === 'closed' ? gate.why : null} onWorker={setAsked}>
      <WorkerStack on={stacked} worker={asked} chat="" top={(open, onSide) => top(true, open, onSide)} agent={agent} live={live} stop={stop} sidebar={sidebar}>
        <WorkerScope workers={workers} worker={worker}>
          <ChatLayout narrow={narrow} sideOpen={sideOpen} top={top(worker !== undefined, sideOpen, toggleSide)} main={main} rows={rows} place={place} dock={dock} sidebar={sidebar} />
        </WorkerScope>
      </WorkerStack>
    </PrivateContexts>
  );
}
