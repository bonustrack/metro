import { type ReactElement, type ReactNode, useMemo, useState } from 'react';
import type { ChatHistory } from '@metro-labs/client/api/chat-history';
import { Column } from '@stage-labs/kit/react-native/column';
import { NotFoundError } from '@metro-labs/client/api/client';
import type { ChatPage as Page } from '@metro-labs/client/api/chats';
import { ErrorState } from '../ui/ErrorState.js';
import { StateBlock } from '../ui/StateBlock.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import { WorkerDock } from './WorkerView.js';
import { WorkerBody, WorkerStack, WorkerSwipe, useWorkerStacked } from './WorkerLayers.js';
import { WorkerScope } from './WorkerPath.js';
import { BareTop, ChatOpening } from './ChatOpening.js';
import { MessageSearch } from './MessageSearch.js';
import { threadOrder } from '../../lib/chat-order.js';
import { LinkNotice } from './LinkNotice.js';
import { MessageLinkContext } from './MessageMenu.js';
import { TopBar, useFill, useSideOpen } from './ChatTop.js';
import { QuestionDock } from './QuestionCard.js';
import { isChannel, workerAgent, writerOf } from '../../lib/chat-channel-view.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { closedWhy, gateOf } from '../../lib/chat-gate.js';
import { useChatQuery, useReachableGate, type ChatGate } from '../../lib/chat-queries.js';
import { directoryOf, type Directory } from '../../lib/chat-room.js';
import { useChannel, type Channel } from '../../lib/use-channel.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { chatView } from '../../lib/chat-scroll-kept.js';
import { useEarlierMessages } from '../../lib/use-earlier-messages.js';
import { useFeedPlace } from '../../lib/use-feed-place.js';
import { useLinkedMessage } from '../../lib/use-linked-message.js';
import { phoneOpener } from '../../lib/phone-browser.js';
import { useStable } from '../../lib/use-stable.js';
import { chatTokens, modelNames } from '../../lib/chat-workers.js';
import { answeredReplies } from '../../lib/chat-answered.js';
import { mentionChoices, type MentionChoice } from '../../lib/mention-menu.js';
import { go } from '../../lib/nav.js';
import { useStartWhenGone } from '../../lib/reopen-screen.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useIsNarrow } from '../../lib/media.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { ChatContexts } from './ChatContexts.js';
import { ChannelDock } from './ChannelDock.js';
import { channelRows } from './ChannelRows.js';
import { ChatDock } from './ChatDock.js';
import { ChatLayout } from './ChatLayout.js';
import type { SidebarProps } from './ChatSidebar.js';
import { feedChange, feedRows, liveOf, workerStop, type Answers } from './FeedRows.js';

interface ConversationProps {
  page: Page;
  directory: Directory;
  worker: string | undefined;
  message: string | undefined;
  fetching: boolean;
}

function useMentionPeople(page: Page, { serverOf, face }: Directory): MentionChoice[] {
  const { data } = useOrganizationQuery();
  const { chat, people } = page;
  const name = serverOf(chat.agent)?.name ?? null;
  return useMemo(() => {
    const organization = data === undefined ? null : data.members.map((member) => ({ id: member.userId, name: member.name, email: member.email, picture: member.picture }));
    const agents = chat.agents.filter((id) => id !== chat.agent).map((id) => ({ id, ...face(id) }));
    return mentionChoices({ chat, people, organization, agent: { ...face(chat.agent), name }, agents, me: activeAccount()?.user.id ?? null });
  }, [chat, people, data, name, face]);
}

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
  const all = [...history.messages.slice(0, count), ...talk.shown.messages];
  const feed = count === 0 ? talk : { ...talk, shown: { ...talk.shown, messages: isChannel(page.chat) ? all : threadOrder(all) } };
  return { earlier, history, feed, place, jump };
}

interface FeedInput {
  page: Page;
  people: Page['people'];
  feed: Conversation;
  channel: Channel;
  directory: Directory;
  answers: Answers;
}

function rowsOf({ page, people, feed, channel, directory, answers }: FeedInput): ReactElement[] {
  if (channel.room !== null) return channelRows({ page, people, talk: feed, talks: channel.talks, answers, directory });
  return feedRows({ ...page, people }, feed, directory.face(page.chat.agent), answers, false, answeredReplies(page.messages, page.replyModels));
}

interface PageDockProps {
  page: Page;
  channel: Channel;
  directory: Directory;
  gate: ChatGate;
  mentions: readonly MentionChoice[];
  answers: Answers;
  notice: ReactNode;
}

function PageDock({ page, channel, directory, gate, mentions, answers, notice }: PageDockProps): ReactNode {
  const { chat } = page;
  const { talk } = channel;
  if (channel.room !== null) return <ChannelDock page={page} channel={channel} directory={directory} people={mentions} notice={notice} />;
  const above = <>{notice}<QuestionDock talk={talk} people={page.people} guests={chat.guests.map((guest) => guest.id)} onReply={answers.reply} onPost={answers.post} /></>;
  return <ChatDock chat={chat.id} project={chat.tags.project} agentId={chat.agent} agent={directory.face(chat.agent)} talk={talk} gate={gate} people={mentions} above={above} onSend={talk.actions.send} />;
}

function sidebarOf(page: Page, { face, ...rest }: Pick<Directory, 'face'> & Pick<SidebarProps, 'workers' | 'current' | 'stop'>): SidebarProps {
  const { chat, people, messages, spend, models, channel } = page;
  const agents = chat.agents.map((id) => ({ id, face: face(id) }));
  return { chat, people, agents, agentId: chat.agent, tokens: chatTokens(messages, rest.workers), spend, models, names: modelNames(messages), channel, ...rest };
}

function Conversation({ page, directory, worker: asked, message, fetching }: ConversationProps): ReactNode {
  const { chat } = page;
  const { face, serverOf } = directory;
  const stacked = useWorkerStacked();
  const worker = stacked ? undefined : asked;
  const channel = useChannel(page, directory);
  const { talk, talks } = channel;
  const { status, actions, workers } = talk;
  const agent = face(workerAgent(page, talks, asked));
  const mentions = useMentionPeople(page, directory);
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
  const rows = worker === undefined ? rowsOf({ page, people: history.people, feed, channel, directory, answers }) : null;
  const gate = useReachableGate(gateOf(chat, serverOf(chat.agent), status));
  const dock = worker === undefined ? <PageDock page={page} channel={channel} directory={directory} gate={gate} mentions={mentions} answers={answers} notice={<LinkNotice state={linkState} />} /> : <WorkerDock worker={workers.find((w) => w.id === worker)} stop={stop} />;
  const sidebar = sidebarOf(page, { face, workers, current: worker ?? null, stop });
  const layout = (
    <WorkerScope workers={workers} worker={worker}>
      <ChatLayout narrow={narrow} sideOpen={sideOpen} top={top(worker !== undefined, sideOpen, toggleSide)} main={main} rows={rows} place={place} dock={dock} sidebar={sidebar} />
      {searching && asked === undefined ? <MessageSearch chat={chat.id} nameOf={(one) => face(writerOf(one, chat.agent)).name} current={history} onPick={pick} onClose={() => { setSearching(false); }} /> : null}
    </WorkerScope>
  );
  return (
    <ChatContexts page={page} talk={talk} mentions={mentions} closed={closedWhy(gate)} waiting={channel.waiting} room={channel.room}>
      {channel.followed}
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
  const directory = useMemo(() => directoryOf(servers ?? []), [servers]);
  useDocumentTitle(data?.chat.title ?? 'Chat');
  useStartWhenGone({ kind: 'chat', id, worker }, isMissing(data, error));
  if (error instanceof NotFoundError || (error !== null && data === undefined)) return <Unopened><ChatFailure error={error} onRetry={refetch} /></Unopened>;
  if (serversError !== null && servers === undefined) return <Unopened><ChatFailure error={serversError} onRetry={refetchServers} /></Unopened>;
  if (data === undefined || servers === undefined) return <WorkerSwipe chat={id} worker={worker}><ChatOpening id={id} worker={worker} servers={servers} /></WorkerSwipe>;
  return <Conversation page={data} directory={directory} worker={worker} message={message} fetching={isReread(message, query)} />;
}
