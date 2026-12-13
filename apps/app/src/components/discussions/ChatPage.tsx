import { Fragment, type ReactElement, type ReactNode, useMemo, useState } from 'react';
import type { ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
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
import { threadRows, type AgentFace } from './ChatMessages.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ChatMenu, useRenameChat } from './ChatMenu.js';
import { InlineRename, useRenameEdit, type RenameEdit } from '../ui/InlineRename.js';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { ChatSidebar, ChatSidebarSkeleton, SidebarBody, type SidebarProps } from './ChatSidebar.js';
import { WorkerStatesContext, type Answer, type WorkerStates } from './ChatParts.js';
import { LivePostRow, LiveReplyRow } from './LiveRows.js';
import { WorkerDock, WorkerView, type WorkerStop } from './WorkerView.js';
import { ChatBoxContext } from './ServerApproval.js';
import { ChatFileContext } from './ChatFiles.js';
import { ChatFeed } from './ChatFeed.js';
import { ChatScroll } from './ChatScroll.js';
import { FEED_GUTTER, FeedColumn } from './FeedColumn.js';
import { InBar, useBar } from '../shell/TopBar.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { useConversation, type Conversation } from '../../lib/chat-conversation.js';
import { chatGate, skillsSourceOf, useChatQuery, type ChatGate } from '../../lib/chat-queries.js';
import { useChatModelChoice, useChoiceWait, workRuns } from '../../lib/chat-choice.js';
import { useChatEffort } from '../../lib/chat-effort.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { useStable } from '../../lib/use-stable.js';
import { latestWorkerParts, type ChatWorker } from '../../lib/chat-workers.js';
import { dockState, replyGoing, type LiveTurn } from '../../lib/chat-turn.js';
import { go } from '../../lib/nav.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { SHRINK, WEB, webOnly } from '../../lib/style.js';
import { useIsNarrow } from '../../lib/media.js';
import { AVATAR_SIZE, CHAT_BAR_PAD, CHAT_TOP_BAR, ICON_SIZE, PHONE_PAD } from '../ui/sizes.js';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { routeHash } from '@metro-labs/client/route';

const faceOf = (server: Server | undefined, fallback: string): AgentFace => ({
  name: server === undefined ? 'Agent' : serverLabel(server),
  seed: server === undefined ? fallback : agentSeed(server),
  avatar: server?.avatar ?? null,
});

const shownLength = (parts: readonly ChatPart[]): number => parts.reduce((n, part) => n + (part.type === 'text' ? part.text.length : 100), 0);

const GUTTER = FEED_GUTTER;

const TOP_BAR = webOnly({ position: 'sticky', top: 0, zIndex: 3 });
const TITLE_INPUT = { flex: 1, fontFamily: fontName.sans, fontSize: FONT_SIZE.xl } as const;
const FILL = webOnly({ minHeight: '100vh' });
const BELOW_BAR = webOnly({ minHeight: `calc(100vh - ${String(CHAT_TOP_BAR)}px)` });

const useFill = (): ViewStyle => (useBar() === null ? FILL : BELOW_BAR);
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

interface Answers {
  reply: Answer;
  post: Answer;
}

function feedRows(page: Page, talk: Conversation, agent: AgentFace, answers: Answers): ReactElement[] {
  const { shown, watched, post } = talk;
  const live = watched ? <LiveReplyRow key="live" agent={agent} talk={talk} people={page.people} onAnswer={answers.reply} /> : null;
  const rows = threadRows({ messages: shown.messages, keyOf: shown.keyOf, people: page.people, me: activeAccount()?.user.id ?? null, agent, live, liveAfter: talk.liveAfter, onAnswer: answers.reply });
  return post === null ? rows : [...rows, <LivePostRow key="post" agent={agent} post={post} onAnswer={answers.post} />];
}

const NO_PARTS: ChatPart[] = [];
const NO_WORKERS: LiveWorker[] = [];

function useWorkerStates(page: Page, talk: Conversation): WorkerStates {
  const running = talk.live.view?.workers ?? NO_WORKERS;
  const parts = talk.watched ? talk.reply.live.parts : NO_PARTS;
  return useMemo(() => ({ parts: latestWorkerParts(page.messages, parts), running: new Map(running.map((w) => [w.id, w])) }), [page.messages, parts, running]);
}

function workerStop(talk: Conversation): WorkerStop | null {
  const { view, stop, stopWorker } = talk.live;
  return view === null ? null : { state: stop, ask: stopWorker };
}

const workerHeading = (worker: string | undefined, workers: readonly ChatWorker[]): { id: string; title: string } | null =>
  worker === undefined ? null : { id: worker, title: workers.find((w) => w.id === worker)?.title ?? 'Worker' };

interface LayoutProps {
  narrow: boolean;
  sideOpen: boolean;
  top: ReactNode;
  main: ReactNode;
  rows: ReactElement[] | null;
  dock: ReactNode;
  sidebar: SidebarProps;
}

function Feed({ main, rows }: Pick<LayoutProps, 'main' | 'rows'>): ReactNode {
  if (rows !== null) return <ChatFeed rows={rows} />;
  return (
    <ChatScroll follow>
      <FeedColumn>{main}</FeedColumn>
    </ChatScroll>
  );
}

function ChatLayout({ narrow, sideOpen, top, main, rows, dock, sidebar }: LayoutProps): ReactNode {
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
              <Feed main={main} rows={rows} />
              {dock}
            </Fragment>
          )}
        </Column>
        {!narrow && sideOpen ? <ChatSidebar {...sidebar} /> : null}
      </Row>
    </Column>
  );
}

function ChatContexts({ page, talk, children }: { page: Page; talk: Conversation; children: ReactNode }): ReactNode {
  const { host } = talk;
  const { id, agent } = page.chat;
  const decide = useStable(talk.actions.decide);
  const ticket = useStable(() => page.ticket);
  const live = talk.status?.state === 'live';
  const box = useMemo(() => ({ host, agent, live, decide }), [host, agent, live, decide]);
  const files = useMemo(() => ({ host, chat: id, ticket }), [host, id, ticket]);
  const states = useWorkerStates(page, talk);
  return (
    <ChatBoxContext.Provider value={box}>
      <ChatFileContext.Provider value={files}>
        <WorkerStatesContext.Provider value={states}>{children}</WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}

function Conversation({ page, server, worker }: ConversationProps): ReactNode {
  const { chat } = page;
  const talk = useConversation(page, server);
  const { status, reply, watched, actions, workers, shown } = talk;
  const agent = useMemo(() => faceOf(server, chat.agent), [server, chat.agent]);
  const answers = { reply: useStable(actions.answer), post: useStable(actions.answerPost) };
  const narrow = useIsNarrow();
  const [sideOpen, toggleSide] = useSideOpen(narrow, worker ?? '');
  useStickToBottom(`${worker ?? ''}:${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}:${String(shownLength(talk.post?.parts ?? []))}`);
  const top = <TopBar chat={chat} agent={agent} worker={workerHeading(worker, workers)} sideOpen={sideOpen} onSide={toggleSide} />;
  const main = worker === undefined ? null : <WorkerBody chat={chat.id} worker={worker} workers={workers} live={watched ? reply.live : null} agent={agent} />;
  const rows = worker === undefined ? feedRows(page, talk, agent, answers) : null;
  const dock = worker === undefined ? <Dock chat={chat.id} agentId={chat.agent} agent={agent} talk={talk} gate={chatGate(server, status)} onSend={actions.send} /> : <WorkerDock worker={workers.find((w) => w.id === worker)} stop={workerStop(talk)} />;
  const sidebar = { chat, people: page.people, agent, workers, current: worker ?? null, stop: workerStop(talk) };
  return (
    <ChatContexts page={page} talk={talk}>
      <ChatLayout narrow={narrow} sideOpen={sideOpen} top={top} main={main} rows={rows} dock={dock} sidebar={sidebar} />
    </ChatContexts>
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

function Opening(): ReactNode {
  const bar = useBar();
  const narrow = useIsNarrow();
  const [sideOpen] = useSideOpen(narrow, '');
  return (
    <Column weight={1} style={bar === null ? FILL : BELOW_BAR}>
      {bar === null ? (
        <Row align="center" padding={{ x: GUTTER, y: CHAT_BAR_PAD }} minHeight={CHAT_TOP_BAR}>
          <ChatsBack />
        </Row>
      ) : null}
      <Row weight={1} align={WEB ? 'start' : 'stretch'}>
        <Column weight={1} minWidth={0} style={BELOW_BAR}>
          <CenteredSpinner />
        </Column>
        {!narrow && sideOpen ? <ChatSidebarSkeleton /> : null}
      </Row>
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
  if (data === undefined || servers === undefined) return <Opening />;
  return <Conversation page={data} server={servers.find((s) => s.id === data.chat.agent)} worker={worker} />;
}
