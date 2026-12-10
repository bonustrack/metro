import { Fragment, type ReactNode, useState } from 'react';
import type { ViewStyle } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart } from '@metro-labs/core/chat';
import { NotFoundError } from '@metro-labs/client/api/client';
import type { Chat, ChatPage as Page } from '@metro-labs/client/api/chats';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { AgentAvatar } from '../AgentAvatar.js';
import { ErrorState } from '../ui/ErrorState.js';
import { side } from '../ui/edges.js';
import { Spinner } from '../Spinner.js';
import { RoundButton } from '../ui/RoundButton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AgentReply, LiveMark, Thread, type AgentFace } from './ChatMessages.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ChatMenu, useRenameChat } from './ChatMenu.js';
import { InlineRename, useRenameEdit, type RenameEdit } from '../ui/InlineRename.js';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { ChatSidebar, SidebarBody, type SidebarProps, type WorkerStop } from './ChatSidebar.js';
import { WorkerStatesContext, type WorkerStates } from './ChatParts.js';
import { WorkerView } from './WorkerView.js';
import { ChatBoxContext } from './ServerApproval.js';
import { ChatFileContext } from './ChatFiles.js';
import { ChatScroll } from './ChatScroll.js';
import { InBar, useBar } from '../shell/TopBar.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { useConversation, type Conversation } from '../../lib/chat-conversation.js';
import { chatGate, skillsSourceOf, useChatQuery, type ChatGate } from '../../lib/chat-queries.js';
import { useChatModelChoice, useChoiceWait, workRuns } from '../../lib/chat-choice.js';
import { useChatEffort } from '../../lib/chat-effort.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { latestWorkerParts, type ChatWorker } from '../../lib/chat-workers.js';
import type { LivePost } from '@metro-labs/client/api/chat-turns';
import { dockState, noteKind, replyGoing, type LiveTurn } from '../../lib/chat-turn.js';
import { go } from '../../lib/nav.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { CENTER_SELF, SHRINK, WEB, webOnly } from '../../lib/style.js';
import { useIsNarrow } from '../../lib/media.js';
import { AVATAR_SIZE, CHAT_BAR_PAD, CHAT_TOP_BAR, CHAT_WIDTH, ICON_SIZE, PHONE_PAD } from '../ui/sizes.js';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { routeHash } from '@metro-labs/client/route';

const faceOf = (server: Server | undefined, fallback: string): AgentFace => ({
  name: server === undefined ? 'Agent' : serverLabel(server),
  seed: server === undefined ? fallback : agentSeed(server),
  avatar: server?.avatar ?? null,
});

const shownLength = (parts: readonly ChatPart[]): number => parts.reduce((n, part) => n + (part.type === 'text' ? part.text.length : 100), 0);

const GUTTER = 18;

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

const TOP_BAR = webOnly({ position: 'sticky', top: 0, zIndex: 3 });
const TITLE_INPUT = { flex: 1, fontFamily: fontName.sans, fontSize: FONT_SIZE.xl } as const;
const FILL = webOnly({ minHeight: '100vh' });
const BELOW_BAR = webOnly({ minHeight: `calc(100vh - ${String(CHAT_TOP_BAR)}px)` });

const useFill = (): ViewStyle => (useBar() === null ? FILL : BELOW_BAR);
const MESSAGE_GAP = 32;
const LAST_MESSAGE_ROOM = 48;
const SIDE_KEY = 'metro.chat.side';

const titleOf = (chat: Chat): string => (chat.title === '' ? 'Chat' : chat.title);

function useSideOpen(narrow: boolean, page: string): [boolean, () => void] {
  const [wide, setWide] = useState(() => readItem(SIDE_KEY) !== 'closed');
  const [phoneOn, setPhoneOn] = useState<string | null>(null);
  const toggle = (): void => {
    if (narrow) {
      setPhoneOn(phoneOn === page ? null : page);
      return;
    }
    writeItem(SIDE_KEY, wide ? 'closed' : null);
    setWide(!wide);
  };
  return [narrow ? phoneOn === page : wide, toggle];
}

interface TopBarProps {
  chat: Chat;
  agent: AgentFace;
  worker: { id: string; title: string } | null;
  sideOpen: boolean;
  onSide: () => void;
}

function ChatsBack(): ReactNode {
  const palette = useKitPalette();
  if (!useIsNarrow()) return null;
  return (
    <RouteLink to={routeHash({ kind: 'chat-home' })} label="Back to Chats">
      <Icon name="arrowLeft" size={ICON_SIZE.lg} color={palette.link} />
    </RouteLink>
  );
}

function ChatTitle({ chat, edit }: { chat: Chat; edit: RenameEdit }): ReactNode {
  const palette = useKitPalette();
  const rename = useRenameChat(chat);
  return (
    <InlineRename value={titleOf(chat)} label="Rename this chat" edit={edit} inputStyle={[TITLE_INPUT, { color: palette.link }]} onRename={rename} style={SHRINK}>
      {(shown) => <Text size="xl" numberOfLines={1} style={SHRINK}>{shown}</Text>}
    </InlineRename>
  );
}

function TopBar({ chat, agent, worker, sideOpen, onSide }: TopBarProps): ReactNode {
  const palette = useKitPalette();
  const edit = useRenameEdit();
  const bar = useBar();
  const title = (
    <>
      {worker === null ? <ChatsBack /> : null}
      {worker === null ? <AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} /> : <RoundButton ghost label="Back to the chat" icon="arrowLeft" onPress={() => { go({ kind: 'chat', id: chat.id }); }} />}
      {worker === null ? <ChatTitle chat={chat} edit={edit} /> : <Text size="xl" numberOfLines={1} style={SHRINK}>{worker.title}</Text>}
    </>
  );
  const actions = (
    <>
      <RoundButton ghost label={sideOpen ? 'Hide details' : 'Show details'} icon="sidebar" onPress={onSide} />
      <ChatMenu chat={chat} onRename={() => { edit.set(titleOf(chat)); }} />
    </>
  );
  if (bar !== null) return <InBar title={title} action={actions} />;
  return (
    <Column background={palette.bg} border={{ bottom: side(palette.border) }} style={TOP_BAR}>
      <Row align="center" gap={10} padding={{ x: GUTTER, y: CHAT_BAR_PAD }}>
        {title}
        <Column weight={1} />
        {actions}
      </Row>
    </Column>
  );
}

interface DockProps {
  chat: string;
  agentId: string;
  agent: AgentFace;
  talk: Conversation;
  gate: ChatGate;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
}

function Dock({ chat, agentId, agent, talk, gate, onSend }: DockProps): ReactNode {
  const me = activeAccount()?.user.id ?? null;
  const { reply, watched, queue, status } = talk;
  const { waiting, stoppable } = dockState(reply.live, watched, queue);
  const [effort, pickEffort] = useChatEffort(chat);
  const [model, pickModel] = useChatModelChoice(chat);
  const wait = useChoiceWait(workRuns(talk.live.view, talk.post));
  return (
    <Composer
      placeholder={`Message ${agent.name}`}
      waiting={waiting}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      docked
      pending={status === undefined}
      autoFocus={WEB}
      attach={gate.kind === 'open' && filesAllowed(status)}
      history={ownTexts(talk.shown.messages, me)}
      draft={{ read: () => draftOf(me, chat), keep: (text) => { keepDraft(me, chat, text); } }}
      skillsOf={skillsSourceOf(agentId, gate)}
      onSend={onSend}
      onStop={stoppable ? reply.stop : undefined}
      stopping={reply.stopping}
      sendWhileAnswering={queue}
      footer={<ChatControls host={talk.host} status={status} effort={effort} onEffort={(next) => { wait.changed(); pickEffort(next); }} model={model} onModel={(next) => { wait.changed(); pickModel(next); }} note={wait.note} />}
    />
  );
}

interface ConversationProps {
  page: Page;
  server: Server | undefined;
  worker: string | undefined;
}

function WorkerBody({ chat, worker, workers, live, agent }: { chat: string; worker: string; workers: ChatWorker[]; live: LiveTurn | null; agent: AgentFace }): ReactNode {
  const found = workers.find((w) => w.id === worker);
  if (found === undefined && live !== null && (live.phase === 'idle' || replyGoing(live))) return <CenteredSpinner />;
  return <WorkerView chat={chat} worker={found} agent={agent} />;
}

interface CenterProps {
  page: Page;
  talk: Conversation;
  worker: string | undefined;
  agent: AgentFace;
}

function LiveReplyRow({ agent, talk }: { agent: AgentFace; talk: Conversation }): ReactNode {
  const { reply, last, actions } = talk;
  return (
    <AgentReply
      agent={agent}
      since={talk.liveSince}
      parts={reply.live.parts}
      live={replyGoing(reply.live)}
      settled={reply.live.phase === 'done'}
      state={reply.live.state}
      error={reply.live.error}
      note={<LiveNote live={reply.live} since={talk.liveSince} last={last} count={talk.resends} stopError={reply.stopError} onRetry={actions.retry} />}
      onAnswer={actions.answer}
    />
  );
}

function LivePostRow({ agent, post, onAnswer }: { agent: AgentFace; post: LivePost; onAnswer: (approval: string, allow: boolean) => Promise<void> }): ReactNode {
  return <AgentReply agent={agent} parts={post.parts} live={!post.done} settled={post.done} state={post.state} error={null} onAnswer={onAnswer} />;
}

function Center({ page, talk, worker, agent }: CenterProps): ReactNode {
  const { shown, workers, reply, watched, actions, post } = talk;
  if (worker !== undefined) return <WorkerBody chat={page.chat.id} worker={worker} workers={workers} live={watched ? reply.live : null} agent={agent} />;
  return (
    <Fragment>
      <Thread messages={shown.messages} keyOf={shown.keyOf} people={page.people} me={activeAccount()?.user.id ?? null} agent={agent} live={watched ? <LiveReplyRow agent={agent} talk={talk} /> : null} liveAfter={talk.liveAfter} onAnswer={actions.answer} />
      {post === null ? null : <LivePostRow agent={agent} post={post} onAnswer={actions.answerPost} />}
    </Fragment>
  );
}

function workerStates(page: Page, talk: Conversation): WorkerStates {
  const running = talk.live.view?.workers ?? [];
  return { parts: latestWorkerParts(page.messages, talk.watched ? talk.reply.live.parts : []), running: new Map(running.map((w) => [w.id, w])) };
}

function workerStop(talk: Conversation): WorkerStop | null {
  const { view, stopping, stopError, stopWorkers } = talk.live;
  if (view === null) return null;
  return { running: view.workers.length > 0, stopping, error: stopError, stop: stopWorkers };
}

const workerHeading = (worker: string | undefined, workers: readonly ChatWorker[]): { id: string; title: string } | null =>
  worker === undefined ? null : { id: worker, title: workers.find((w) => w.id === worker)?.title ?? 'Worker' };

interface LayoutProps {
  narrow: boolean;
  sideOpen: boolean;
  top: ReactNode;
  main: ReactNode;
  dock: ReactNode;
  sidebar: SidebarProps;
}

function ChatLayout({ narrow, sideOpen, top, main, dock, sidebar }: LayoutProps): ReactNode {
  return (
    <Column weight={1} style={useFill()}>
      {top}
      <Row weight={1} align={WEB ? 'start' : 'stretch'}>
        <Column weight={1} minWidth={0} style={BELOW_BAR}>
          {narrow && sideOpen ? (
            <ChatScroll follow={false}>
              <SidebarBody {...sidebar} />
            </ChatScroll>
          ) : (
            <Fragment>
              <ChatScroll follow>
                <Column weight={WEB ? 1 : undefined} gap={MESSAGE_GAP} width="100%" maxWidth={CHAT_WIDTH + 2 * GUTTER} padding={{ x: GUTTER, top: 24, bottom: LAST_MESSAGE_ROOM }} style={CENTER_SELF}>
                  {main}
                </Column>
              </ChatScroll>
              {dock}
            </Fragment>
          )}
        </Column>
        {!narrow && sideOpen ? <ChatSidebar {...sidebar} /> : null}
      </Row>
    </Column>
  );
}

function Conversation({ page, server, worker }: ConversationProps): ReactNode {
  const { chat } = page;
  const talk = useConversation(page, server);
  const { host, status, reply, watched, actions, workers, shown } = talk;
  const agent = faceOf(server, chat.agent);
  const narrow = useIsNarrow();
  const [sideOpen, toggleSide] = useSideOpen(narrow, worker ?? '');
  useStickToBottom(`${worker ?? ''}:${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}:${String(shownLength(talk.post?.parts ?? []))}`);
  const top = <TopBar chat={chat} agent={agent} worker={workerHeading(worker, workers)} sideOpen={sideOpen} onSide={toggleSide} />;
  const main = <Center page={page} talk={talk} worker={worker} agent={agent} />;
  const dock = worker === undefined ? <Dock chat={chat.id} agentId={chat.agent} agent={agent} talk={talk} gate={chatGate(server, status)} onSend={actions.send} /> : null;
  const sidebar = { chat, people: page.people, agent, workers, current: worker ?? null, control: workerStop(talk) };
  return (
    <ChatBoxContext.Provider value={{ host, agent: chat.agent, live: status?.state === 'live', decide: actions.decide }}>
      <ChatFileContext.Provider value={{ host, chat: chat.id, ticket: page.ticket }}>
        <WorkerStatesContext.Provider value={workerStates(page, talk)}>
          <ChatLayout narrow={narrow} sideOpen={sideOpen} top={top} main={main} dock={dock} sidebar={sidebar} />
        </WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}

export function CenteredSpinner(): ReactNode {
  return (
    <Column weight={1} align="center" justify="center" accessibilityLabel="Loading">
      <Spinner />
    </Column>
  );
}

function Unopened({ children }: { children: ReactNode }): ReactNode {
  const bar = useBar();
  return (
    <Column weight={1} style={bar === null ? FILL : BELOW_BAR}>
      {bar === null ? (
        <Row align="center" padding={{ x: GUTTER, y: CHAT_BAR_PAD }} minHeight={CHAT_TOP_BAR}>
          <ChatsBack />
        </Row>
      ) : null}
      {children}
    </Column>
  );
}

function ChatFailure({ error, onRetry }: { error: Error; onRetry: () => unknown }): ReactNode {
  return (
    <Column weight={1} align="center" justify="center" padding={{ x: PHONE_PAD }} style={useFill()}>
      {error instanceof NotFoundError ? (
        <StateBlock icon="chat" title="This chat is not here" text="It was deleted, or it is not shared with you." action={{ label: 'Open your chats', onPress: () => { go({ kind: 'chat-home' }); } }} />
      ) : (
        <ErrorState title="Could not open this chat" text={queryError(error, 'metro.box did not answer.')} onRetry={onRetry} />
      )}
    </Column>
  );
}

export function ChatPage({ id, worker }: { id: string; worker?: string }): ReactNode {
  const { data, error, refetch } = useChatQuery(id);
  const { data: servers, error: serversError, refetch: refetchServers } = useServersQuery();
  useDocumentTitle(data?.chat.title ?? 'Chat');
  if (error instanceof NotFoundError || (error !== null && data === undefined)) return <Unopened><ChatFailure error={error} onRetry={refetch} /></Unopened>;
  if (serversError !== null && servers === undefined) return <Unopened><ChatFailure error={serversError} onRetry={refetchServers} /></Unopened>;
  if (data === undefined || servers === undefined) return <Unopened><CenteredSpinner /></Unopened>;
  return <Conversation page={data} server={servers.find((s) => s.id === data.chat.agent)} worker={worker} />;
}
