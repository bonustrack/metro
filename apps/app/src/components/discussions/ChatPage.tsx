import { Fragment, type ReactElement, type ReactNode, useMemo, useState } from 'react';
import type { ChatHistory } from '@metro-labs/client/api/chat-history';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import type { ChatPart, SentModel } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import { NotFoundError } from '@metro-labs/client/api/client';
import type { Chat, ChatPage as Page } from '@metro-labs/client/api/chats';
import type { Server } from '@metro-labs/client/api/servers';
import { ErrorState } from '../ui/ErrorState.js';
import { StateBlock } from '../ui/StateBlock.js';
import { threadRows, type AgentFace } from './ChatMessages.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import { isOwn, ownTexts } from '../../lib/chat-recall.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ChatSidebar, SidebarBody, type SidebarProps } from './ChatSidebar.js';
import { ApprovalAnswererContext, WorkerStatesContext, type Answer, type WorkerStates } from './ChatParts.js';
import { browserAllowed } from '../../lib/chat-live.js';
import { BrowserRow } from './LiveBrowser.js';
import { LivePostRow, LiveReplyRow, SendNowRow } from './LiveRows.js';
import { WorkerDock, type WorkerStop } from './WorkerView.js';
import { WorkerBody, WorkerStack, WorkerSwipe, useWorkerStacked } from './WorkerLayers.js';
import { WorkerScope } from './WorkerPath.js';
import { ChatBoxContext } from './ServerApproval.js';
import { ChatFileContext } from './ChatFiles.js';
import { useFileSource } from './chat-file-read.js';
import { ChatGallery } from './ImageViewer.js';
import { AgentClosedContext } from './AgentClosed.js';
import { ChatFeed } from './ChatFeed.js';
import { BareTop, ChatOpening } from './ChatOpening.js';
import { ChatScroll } from './ChatScroll.js';
import { MarkUnread } from './ChatMenu.js';
import { MessageSearch } from './MessageSearch.js';
import { threadOrder } from '../../lib/chat-order.js';
import { LinkNotice } from './LinkNotice.js';
import { MessageLinkContext } from './MessageMenu.js';
import { ReportReplies } from './ReportReply.js';
import { BELOW_BAR, TopBar, faceOf, useFill, useSideOpen } from './ChatTop.js';
import { FeedColumn } from './FeedColumn.js';
import { Composer } from './Composer.js';
import { QuestionDock } from './QuestionCard.js';
import { ChatControls } from './ComposerControls.js';
import { useComposerModel } from './composer-model.js';
import { useSentModel } from './ModelPicker.js';
import { fileMaxOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { useConversation, type Conversation } from '../../lib/chat-conversation.js';
import { postAnswerer } from '../../lib/chat-askers.js';
import { useWatching } from '../../lib/chat-watch.js';
import { chatGate, skillsSourceOf, useChatQuery, useSkillLinks, type ChatGate, useReachableGate } from '../../lib/chat-queries.js';
import { useChatEffort } from '../../lib/chat-effort.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { chatView } from '../../lib/chat-scroll-kept.js';
import type { FeedPlace } from '../../lib/chat-place.js';
import { useEarlierMessages } from '../../lib/use-earlier-messages.js';
import { useFeedPlace } from '../../lib/use-feed-place.js';
import { useLinkedMessage } from '../../lib/use-linked-message.js';
import { phoneOpener } from '../../lib/phone-browser.js';
import { useStable } from '../../lib/use-stable.js';
import { chatTokens, latestWorkerParts, modelNames, modelProviders } from '../../lib/chat-workers.js';
import { answeredReplies, type AnsweredBy } from '../../lib/chat-answered.js';
import { dockState, type LiveTurn } from '../../lib/chat-turn.js';
import { mentionChoices, type MentionChoice } from '../../lib/mention-menu.js';
import { useSiblingChats } from '../../lib/chat-link-choices.js';
import { MentionPeopleContext } from '../../lib/mention-people.js';
import { holdsSkillStep, SkillLinksContext } from '../../lib/skill-links.js';
import { go } from '../../lib/nav.js';
import { useStartWhenGone } from '../../lib/reopen-screen.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { WEB } from '../../lib/style.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { PHONE_PAD } from '../ui/sizes.js';

export const shownLength = (parts: readonly ChatPart[]): number => parts.reduce((n, part) => n + (part.type === 'text' ? part.text.length : 100), 0);

const READ_ONLY: ChatGate = { kind: 'closed', why: 'You can read this chat. Only people with write access send messages.' };

interface DockProps {
  chat: string;
  project: string | null;
  agentId: string;
  agent: AgentFace;
  talk: Conversation;
  gate: ChatGate;
  people: readonly MentionChoice[];
  above: ReactNode;
  onSend: (text: string, files: PickedFile[], model: SentModel | null) => Promise<void>;
}

const modelSourceOf = (agent: string, talk: Conversation): { agent: string; host: string | null } => ({ agent, host: talk.reads ? null : talk.host });

function Dock({ chat, project, agentId, agent, talk, gate, people, above, onSend }: DockProps): ReactNode {
  const me = activeAccount()?.user.id ?? null;
  const { reply, watched, queue, status } = talk;
  const { waiting, stoppable } = dockState(reply.live, watched, queue, talk.reads);
  const [effort, pickEffort] = useChatEffort(chat);
  const source = modelSourceOf(agentId, talk);
  const model = useComposerModel(chat, source, talk.shown.messages, status);
  const touch = useIsTouch();
  const chats = useSiblingChats(agentId, project, chat);
  const sentWith = useSentModel(source, model.pick);
  return (
    <Composer
      placeholder={`Ask ${agent.name}`}
      waiting={waiting}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      blockedElsewhere={gate !== READ_ONLY && !touch}
      docked
      above={above}
      autoFocus={WEB}
      attach={gate !== READ_ONLY && filesAllowed(status)}
      fileMax={fileMaxOf(status)}
      history={ownTexts(talk.shown.messages, me)}
      draft={{ read: () => draftOf(me, chat), keep: (text) => { keepDraft(me, chat, text); } }}
      skillsOf={gate === READ_ONLY ? null : skillsSourceOf(agentId, gate)}
      mentionsOf={people}
      chatsOf={gate === READ_ONLY ? undefined : chats}
      onSend={(text, files) => onSend(text, files, sentWith)}
      onStop={stoppable ? reply.stop : undefined}
      stopping={reply.stopping}
      sendWhileAnswering={queue}
      footer={gate === READ_ONLY ? undefined : <ChatControls agent={agentId} host={talk.host} status={status} effort={effort} onEffort={pickEffort} model={model.pick} pending={model.pending} from={model.from} onModel={model.onModel} />}
    />
  );
}

interface ConversationProps {
  page: Page;
  server: Server | undefined;
  worker: string | undefined;
  message: string | undefined;
  fetching: boolean;
}

interface Answers {
  reply: Answer;
  post: Answer;
}

export interface FeedPage {
  chat: Pick<Chat, 'id' | 'guests'>;
  ticket: Page['ticket'];
  people: Page['people'];
  models: Page['models'];
}

function nowRow(page: FeedPage, talk: Conversation, me: string | null): { after: string; row: ReactElement } | null {
  const after = talk.nowAfter;
  const message = after === null ? undefined : talk.shown.messages.find((one) => one.id === after);
  if (talk.host === null || message === undefined) return null;
  const ask = { chat: page.chat.id, host: talk.host, ticket: page.ticket, message: message.id };
  return { after: message.id, row: <SendNowRow key="now" ask={ask} own={isOwn(message, me)} /> };
}

function browserRow(chat: string, { host, status, reads, live }: Conversation): ReactElement | null {
  const id = live.view?.browser;
  if (host === null || !browserAllowed(status) || (!id && !live.browserEnded)) return null;
  return <BrowserRow key={`browser-${chat}`} host={host} reads={reads} chat={chat} id={id} />;
}

export function feedRows(page: FeedPage, talk: Conversation, agent: AgentFace, answers: Answers, outside = false, answeredBy?: ReadonlyMap<string, AnsweredBy>): ReactElement[] {
  const { shown, watched, post } = talk;
  const me = activeAccount()?.user.id ?? null;
  const guests = page.chat.guests.map((guest) => guest.id);
  const live = watched ? <LiveReplyRow key="live" agent={agent} talk={talk} people={page.people} guests={guests} outside={outside} onAnswer={answers.reply} /> : null;
  const rows = threadRows({ messages: shown.messages, keyOf: shown.keyOf, people: page.people, me, agent, live, liveAfter: talk.liveAfter, now: nowRow(page, talk, me), onAnswer: answers.reply, providers: modelProviders(page.models), answeredBy });
  if (post !== null) rows.push(<LivePostRow key="post" agent={agent} post={post} onAnswer={answers.post} />);
  const browser = browserRow(page.chat.id, talk);
  if (browser !== null) rows.push(browser);
  return rows;
}

const NO_PARTS: ChatPart[] = [];
const NO_WORKERS: LiveWorker[] = [];

export function useWorkerStates(page: Pick<Page, 'messages'>, talk: Conversation): WorkerStates {
  const running = talk.live.view?.workers ?? NO_WORKERS;
  const parts = talk.watched ? talk.reply.live.parts : NO_PARTS;
  return useMemo(() => ({ parts: latestWorkerParts(page.messages, parts), running: new Map(running.map((w) => [w.id, w])) }), [page.messages, parts, running]);
}

export const feedChange = ({ shown, watched, reply, post, live }: Conversation): string => `${live.view?.browser ?? ''}:${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}:${String(shownLength(post?.parts ?? []))}`;

export const liveOf = (talk: Conversation): LiveTurn | null => (talk.watched ? talk.reply.live : null);

export function workerStop(talk: Conversation): WorkerStop | null {
  const { view, stop, stopWorker } = talk.live;
  return view === null || talk.reads ? null : { state: stop, ask: stopWorker };
}

interface LayoutProps {
  narrow: boolean;
  sideOpen: boolean;
  top: ReactNode;
  main: ReactNode;
  rows: ReactElement[] | null;
  place: FeedPlace;
  dock: ReactNode;
  sidebar: SidebarProps;
}

function Feed({ chat, main, rows, place }: Pick<LayoutProps, 'main' | 'rows' | 'place'> & { chat: string }): ReactNode {
  if (rows !== null) return <ChatFeed key={chat} rows={rows} place={place} />;
  return (
    <ChatScroll follow>
      <FeedColumn>{main}</FeedColumn>
    </ChatScroll>
  );
}

export function ChatLayout({ narrow, sideOpen, top, main, rows, place, dock, sidebar }: LayoutProps): ReactNode {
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
              <Feed chat={sidebar.chat?.id ?? ''} main={main} rows={rows} place={place} />
              {dock}
            </Fragment>
          )}
        </Column>
        {!narrow && sideOpen ? <ChatSidebar {...sidebar} /> : null}
      </Row>
    </Column>
  );
}

function useMentionPeople(page: Page, server: Server | undefined, agent: AgentFace): MentionChoice[] {
  const { data } = useOrganizationQuery();
  const { chat, people } = page;
  const name = server?.name ?? null;
  return useMemo(() => {
    const organization = data === undefined ? null : data.members.map((member) => ({ id: member.userId, name: member.name, email: member.email, picture: member.picture }));
    return mentionChoices({ chat, people, organization, agent: { name, seed: agent.seed, avatar: agent.avatar }, me: activeAccount()?.user.id ?? null });
  }, [chat, people, data, name, agent]);
}

interface ContextsProps {
  page: Page;
  talk: Conversation;
  mentions: readonly MentionChoice[];
  closed: string | null;
  waiting: boolean;
  children: ReactNode;
}

function ChatContexts({ page, talk, mentions, closed, waiting, children }: ContextsProps): ReactNode {
  const { host, reads } = talk;
  const { id, agent } = page.chat;
  const decide = useStable(talk.actions.decide);
  const ticket = useStable(() => (reads ? page.watch : page.ticket));
  const live = talk.status === undefined ? undefined : talk.status.state === 'live';
  const box = useMemo(() => ({ host: reads ? null : host, agent, live, decide }), [reads, host, agent, live, decide]);
  const files = useFileSource(host, id, ticket, reads, waiting, page.chat.title);
  const states = useWorkerStates(page, talk);
  const skills = useSkillLinks(agent, talk.shown.messages, holdsSkillStep(talk.reply.live.parts) || holdsSkillStep(talk.post?.parts ?? []));
  return (
    <ChatBoxContext.Provider value={box}>
      <ChatFileContext.Provider value={files}>
        <WorkerStatesContext.Provider value={states}>
          <MentionPeopleContext.Provider value={mentions}>
            <SkillLinksContext.Provider value={skills}>
              <ApprovalAnswererContext.Provider value={postAnswerer(talk)}>
                <AgentClosedContext.Provider value={closed}><MarkUnread chat={page.chat}><ReportReplies chat={id}><ChatGallery talk={talk}>{children}</ChatGallery></ReportReplies></MarkUnread></AgentClosedContext.Provider>
              </ApprovalAnswererContext.Provider>
            </SkillLinksContext.Provider>
          </MentionPeopleContext.Provider>
        </WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}

const boxOf = (server: Server | undefined): string | null => (server?.kind === 'box' ? server.host : null);

function useTalk(page: Page, server: Server | undefined): { talk: Conversation; waiting: boolean } {
  const reads = page.chat.access === 'read';
  const box = boxOf(server);
  const watching = useWatching(reads ? box : null, page.watch);
  return { talk: useConversation(page, reads ? watching.host : box, reads), waiting: watching.waiting };
}

const gateOf = (chat: Chat, server: Server | undefined, status: Conversation['status']): ChatGate => (chat.access === 'read' ? READ_ONLY : chatGate(server, status));

const closedWhy = (gate: ChatGate): string | null => (gate.kind === 'closed' && gate !== READ_ONLY ? gate.why : null);

function useSearchHistory(page: Page, talk: Conversation) {
  const current = useMemo(() => ({ messages: page.messages, people: page.people }), [page.messages, page.people]);
  const earlier = useEarlierMessages(page.chat.id, current);
  const { history, hold } = earlier;
  const place = useFeedPlace(page.chat.id, page.place, history.messages, talk.shown.keyOf);
  const jump = (message: string, found: ChatHistory): void => {
    if (!history.messages.some((m) => m.id === message)) hold(found);
    place.jump(message);
  };
  const count = history.messages.length - page.messages.length;
  const feed = count === 0 ? talk : { ...talk, shown: { ...talk.shown, messages: threadOrder([...history.messages.slice(0, count), ...talk.shown.messages]) } };
  return { earlier, history, feed, place, jump };
}

function Conversation({ page, server, worker: asked, message, fetching }: ConversationProps): ReactNode {
  const { chat } = page;
  const stacked = useWorkerStacked();
  const worker = stacked ? undefined : asked;
  const { talk, waiting } = useTalk(page, server);
  const { status, actions, workers } = talk;
  const agent = useMemo(() => faceOf(server, chat.agent), [server, chat.agent]);
  const mentions = useMentionPeople(page, server, agent);
  const answers = { reply: useStable(actions.answer), post: useStable(actions.answerPost) };
  const narrow = useIsNarrow();
  const [sideOpen, toggleSide] = useSideOpen(narrow, worker ?? '');
  const [searching, setSearching] = useState(false);
  const { earlier, history, feed, place, jump } = useSearchHistory(page, talk);
  const pick = (message: string, found: ChatHistory): void => {
    if (narrow && sideOpen) toggleSide();
    setSearching(false);
    jump(message, found);
  };
  const { state: linkState, lit } = useLinkedMessage({ message, worker: asked }, earlier, fetching, pick);
  const links = useMemo(() => ({ chat: chat.id, lit }), [chat.id, lit]);
  useStickToBottom(chatView(chat.id, worker), feedChange(talk), worker === undefined ? place : null);
  const top = (inWorker: boolean, open: boolean, onSide: () => void): ReactNode => <TopBar chat={chat} worker={inWorker} sideOpen={open} onSide={onSide} onSearch={inWorker ? undefined : () => { setSearching(true); }} onPhoneBrowser={inWorker ? undefined : phoneOpener(chat, talk, agent.name)} />;
  const live = liveOf(talk);
  const stop = workerStop(talk);
  const main = worker === undefined ? null : <WorkerBody chat={chat.id} live={live} agent={agent} />;
  const answeredBy = useMemo(() => answeredReplies(page.messages, page.replyModels), [page.messages, page.replyModels]);
  const rows = worker === undefined ? feedRows({ ...page, people: history.people }, feed, agent, answers, false, answeredBy) : null;
  const gate = useReachableGate(gateOf(chat, server, status));
  const above = <><LinkNotice state={linkState} /><QuestionDock talk={talk} people={page.people} guests={page.chat.guests.map((guest) => guest.id)} onReply={answers.reply} onPost={answers.post} /></>;
  const dock = worker === undefined ? <Dock chat={chat.id} project={chat.tags.project} agentId={chat.agent} agent={agent} talk={talk} gate={gate} people={mentions} above={above} onSend={actions.send} /> : <WorkerDock worker={workers.find((w) => w.id === worker)} stop={stop} />;
  const sidebar = { chat, people: page.people, agent, agentId: chat.agent, workers, current: worker ?? null, stop, tokens: chatTokens(page.messages, workers), spend: page.spend, models: page.models, names: modelNames(page.messages) };
  const layout = (
    <WorkerScope workers={workers} worker={worker}>
      <ChatLayout narrow={narrow} sideOpen={sideOpen} top={top(worker !== undefined, sideOpen, toggleSide)} main={main} rows={rows} place={place} dock={dock} sidebar={sidebar} />
      {searching && asked === undefined ? <MessageSearch chat={chat.id} agent={agent.name} current={history} onPick={pick} onClose={() => { setSearching(false); }} /> : null}
    </WorkerScope>
  );
  return (
    <ChatContexts page={page} talk={talk} mentions={mentions} closed={closedWhy(gate)} waiting={waiting}>
      <WorkerStack on={stacked} worker={asked} chat={chat.id} top={(open, onSide) => top(true, open, onSide)} agent={agent} live={live} stop={stop} sidebar={sidebar}><MessageLinkContext.Provider value={links}>{layout}</MessageLinkContext.Provider></WorkerStack>
    </ChatContexts>
  );
}

function Unopened({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column weight={1} style={useFill()}>
      <BareTop />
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

const isMissing = (data: unknown, error: unknown): boolean => data === undefined && error instanceof NotFoundError;
const isReread = (message: string | undefined, query: { isFetching: boolean }): boolean => message !== undefined && query.isFetching;

export function ChatPage({ id, worker, message }: { id: string; worker?: string; message?: string }): ReactNode {
  const query = useChatQuery(id);
  const { data, error, refetch } = query;
  const { data: servers, error: serversError, refetch: refetchServers } = useServersQuery();
  useDocumentTitle(data?.chat.title ?? 'Chat');
  useStartWhenGone({ kind: 'chat', id, worker }, isMissing(data, error));
  if (error instanceof NotFoundError || (error !== null && data === undefined)) return <Unopened><ChatFailure error={error} onRetry={refetch} /></Unopened>;
  if (serversError !== null && servers === undefined) return <Unopened><ChatFailure error={serversError} onRetry={refetchServers} /></Unopened>;
  if (data === undefined || servers === undefined) return <WorkerSwipe chat={id} worker={worker}><ChatOpening id={id} worker={worker} servers={servers} /></WorkerSwipe>;
  return <Conversation page={data} server={servers.find((s) => s.id === data.chat.agent)} worker={worker} message={message} fetching={isReread(message, query)} />;
}
