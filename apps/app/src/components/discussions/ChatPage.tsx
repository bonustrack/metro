import { type ReactNode, useMemo, useState } from 'react';
import type { ChatHistory } from '@metro-labs/client/api/chat-history';
import { Column } from '@stage-labs/kit/react-native/column';
import { NotFoundError } from '@metro-labs/client/api/client';
import type { ChatPage as Page } from '@metro-labs/client/api/chats';
import type { Server } from '@metro-labs/client/api/servers';
import { ErrorState } from '../ui/ErrorState.js';
import { StateBlock } from '../ui/StateBlock.js';
import type { AgentFace } from './ChatMessages.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import { WorkerDock } from './WorkerView.js';
import { WorkerBody, WorkerStack, WorkerSwipe, useWorkerStacked } from './WorkerLayers.js';
import { WorkerScope } from './WorkerPath.js';
import { BareTop, ChatOpening } from './ChatOpening.js';
import { MessageSearch } from './MessageSearch.js';
import { threadOrder } from '../../lib/chat-order.js';
import { LinkNotice } from './LinkNotice.js';
import { MessageLinkContext } from './MessageMenu.js';
import { TopBar, faceOf, useFill, useSideOpen } from './ChatTop.js';
import { QuestionDock } from './QuestionCard.js';
import { useConversation, type Conversation } from '../../lib/chat-conversation.js';
import { useWatching } from '../../lib/chat-watch.js';
import { useChatQuery, useReachableGate } from '../../lib/chat-queries.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { chatView } from '../../lib/chat-scroll-kept.js';
import { useEarlierMessages } from '../../lib/use-earlier-messages.js';
import { useFeedPlace } from '../../lib/use-feed-place.js';
import { useLinkedMessage } from '../../lib/use-linked-message.js';
import { useStable } from '../../lib/use-stable.js';
import { chatTokens, modelNames } from '../../lib/chat-workers.js';
import { answeredReplies } from '../../lib/chat-answered.js';
import { NO_SEAT } from '../../lib/chat-turn.js';
import { mentionChoices, type MentionChoice } from '../../lib/mention-menu.js';
import { go } from '../../lib/nav.js';
import { useStartWhenGone } from '../../lib/reopen-screen.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useIsNarrow } from '../../lib/media.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { ChatContexts } from './ChatContexts.js';
import { ChatDock, closedWhy, gateOf } from './ChatDock.js';
import { ChatLayout } from './ChatLayout.js';
import { feedChange, feedRows, liveOf, workerStop } from './FeedRows.js';

interface ConversationProps {
  page: Page;
  server: Server | undefined;
  worker: string | undefined;
  message: string | undefined;
  fetching: boolean;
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

const boxOf = (server: Server | undefined): string | null => (server?.kind === 'box' ? server.host : null);

function useTalk(page: Page, server: Server | undefined): { talk: Conversation; waiting: boolean } {
  const reads = page.chat.access === 'read';
  const box = boxOf(server);
  const watching = useWatching(reads ? box : null, page.watch);
  return { talk: useConversation(page, reads ? watching.host : box, reads, NO_SEAT), waiting: watching.waiting };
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
  const top = (inWorker: boolean, open: boolean, onSide: () => void): ReactNode => <TopBar chat={chat} worker={inWorker} sideOpen={open} onSide={onSide} onSearch={inWorker ? undefined : () => { setSearching(true); }} />;
  const live = liveOf(talk);
  const stop = workerStop(talk);
  const main = worker === undefined ? null : <WorkerBody chat={chat.id} live={live} agent={agent} />;
  const answeredBy = useMemo(() => answeredReplies(page.messages, page.replyModels), [page.messages, page.replyModels]);
  const rows = worker === undefined ? feedRows({ ...page, people: history.people }, feed, agent, answers, false, answeredBy) : null;
  const gate = useReachableGate(gateOf(chat, server, status));
  const above = <><LinkNotice state={linkState} /><QuestionDock talk={talk} people={page.people} guests={page.chat.guests.map((guest) => guest.id)} onReply={answers.reply} onPost={answers.post} /></>;
  const dock = worker === undefined ? <ChatDock chat={chat.id} project={chat.tags.project} agentId={chat.agent} agent={agent} talk={talk} gate={gate} people={mentions} above={above} onSend={actions.send} /> : <WorkerDock worker={workers.find((w) => w.id === worker)} stop={stop} />;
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
