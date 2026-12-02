import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart } from '@metro-labs/core/chat';
import { HttpError, NotFoundError } from '@metro-labs/client/api/client';
import { decideApproval } from '@metro-labs/client/api/approvals';
import { answerTurn } from '@metro-labs/client/api/chat-turns';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { retryTicket, type Chat, type ChatMessage, type ChatPage as Page } from '@metro-labs/client/api/chats';
import { agentSeed, serverLabel, type Server, type ServerStatus } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { AgentAvatar } from '../AgentAvatar.js';
import { ErrorState } from '../ui/ErrorState.js';
import { side } from '../ui/edges.js';
import { SkeletonLine } from '../ui/RowsSkeleton.js';
import { Spinner } from '../Spinner.js';
import { RoundButton } from '../ui/RoundButton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AgentReply, Thread, type AgentFace } from './ChatMessages.js';
import { ChatMenu } from './ChatMenu.js';
import { ChatSidebar, SidebarBody, type SidebarProps } from './ChatSidebar.js';
import { WorkerView } from './WorkerView.js';
import { ChatBoxContext } from './ServerApproval.js';
import { ChatFileContext } from './ChatFiles.js';
import { Composer } from './Composer.js';
import { filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { refreshApprovals } from '../../lib/agent-status.js';
import { outboxView, outgoingMessage, sendOutgoing, settleOutgoing, useOutgoing, type OutboxView } from '../../lib/chat-outbox.js';
import { chatGate, refreshChat, sendChatMessage, unanswered, useBoxStatus, useChatQuery, type ChatGate } from '../../lib/chat-queries.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { holdGoOn, rememberSend } from '../../lib/chat-sends.js';
import { decidedWords } from '../../lib/chat-words.js';
import { chatWorkers, type ChatWorker } from '../../lib/chat-workers.js';
import { replyGoing, replyHolds, useLiveTurn, type LiveReply, type LiveTurn, type Pending } from '../../lib/chat-turn.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { SHRINK, webOnly } from '../../lib/style.js';
import { useIsNarrow } from '../../lib/media.js';
import { AVATAR_SIZE, CHAT_BAR_PAD, CHAT_TOP_BAR, PHONE_PAD } from '../ui/sizes.js';

const faceOf = (server: Server | undefined, fallback: string): AgentFace => ({
  name: server === undefined ? 'Agent' : serverLabel(server),
  seed: server === undefined ? fallback : agentSeed(server),
  avatar: server?.avatar ?? null,
});

const shownLength = (parts: readonly ChatPart[]): number => parts.reduce((n, part) => n + (part.type === 'text' ? part.text.length : 100), 0);

const GUTTER = 18;
const PLACEHOLDER_WIDTH = 220;

const hostOf = (server: Server | undefined): string | null => (server?.kind === 'box' ? server.host : null);

function TryAgain({ live, onRetry }: { live: LiveTurn; onRetry: () => Promise<void> }): ReactNode {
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
      <Text size="sm" color="secondary">{live.phase === 'missing' ? 'The agent has not answered this message.' : (live.error ?? 'The agent could not be reached.')}</Text>
      <Button color="secondary" size="sm" label="Try again" loading={busy} disabled={busy} onPress={retry} />
      {failed === null ? null : <Text size="sm" color="danger">{failed}</Text>}
    </Column>
  );
}

function LiveNote({ live, stopError, onRetry }: { live: LiveTurn; stopError: string | null; onRetry: () => Promise<void> }): ReactNode {
  if (live.phase === 'idle' || live.phase === 'uploading') return <SkeletonLine width={PLACEHOLDER_WIDTH} />;
  if (stopError !== null && replyGoing(live)) return <Text size="sm" color="danger">{stopError}</Text>;
  if (live.phase === 'done' && live.delivery === 'failed') return <Text size="sm" color="secondary">This reply could not be saved on metro.box, so it is gone once you leave this page.</Text>;
  return live.phase === 'missing' || live.phase === 'failed' ? <TryAgain live={live} onRetry={onRetry} /> : null;
}

const TOP_BAR = webOnly({ position: 'sticky', top: 0, zIndex: 3 });
const FILL = webOnly({ minHeight: '100vh' });
const BELOW_BAR = webOnly({ minHeight: `calc(100vh - ${String(CHAT_TOP_BAR)}px)` });
const INTRO_AVATAR = 64;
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

function TopBar({ chat, agent, worker, sideOpen, onSide }: TopBarProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Column background={palette.bg} border={{ bottom: side(palette.border) }} style={TOP_BAR}>
      <Row align="center" gap={10} padding={{ x: GUTTER, y: CHAT_BAR_PAD }}>
        {worker === null ? <AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} /> : <RoundButton ghost label="Back to the chat" icon="arrowLeft" onPress={() => { go({ kind: 'chat', id: chat.id }); }} />}
        <Text size="xl" numberOfLines={1} style={SHRINK}>{worker === null ? titleOf(chat) : worker.title}</Text>
        <Column weight={1} />
        <RoundButton ghost label={sideOpen ? 'Hide details' : 'Show details'} icon="sidebar" onPress={onSide} />
        <ChatMenu chat={chat} />
      </Row>
    </Column>
  );
}

function Intro({ chat, agent }: { chat: Chat; agent: AgentFace }): ReactNode {
  return (
    <Column gap={14} padding={{ bottom: 12 }}>
      <AgentAvatar seed={agent.seed} src={agent.avatar} size={INTRO_AVATAR} />
      <Text size="2xl" fontWeight="semibold" selectable>{titleOf(chat)}</Text>
    </Column>
  );
}

interface ChatActions {
  send: (text: string, files?: readonly PickedFile[]) => Promise<void>;
  decide: (approval: string, allow: boolean) => Promise<string>;
  answer: (approval: string, allow: boolean) => Promise<void>;
  retry: () => Promise<void>;
}

function useChatActions(page: Page, host: string | null, pending: ChatMessage | null, live: LiveTurn, again: () => void): ChatActions {
  const client = useQueryClient();
  const { chat } = page;
  const send = async (text: string, files: readonly PickedFile[] = []): Promise<void> => {
    if (host === null) throw new Error('This agent cannot chat yet.');
    const shown = outgoingMessage(activeAccount()?.user.id ?? null, text, files, Date.now());
    await sendOutgoing(chat.id, shown, files, () => sendChatMessage(client, chat.id, text, files));
  };
  const decide = async (approval: string, allow: boolean): Promise<string> => {
    if (host === null) throw new Error('This agent cannot chat yet.');
    await decideApproval(approval, allow ? 'allow' : 'deny', baseFromSegment(host));
    refreshApprovals(client, host).catch(logError('chat approvals'));
    if (!allow) return decidedWords(false, null);
    const goOn = `I approved it (${approval}). Go on.`;
    if (pending !== null && replyHolds(live)) {
      holdGoOn(pending.id, goOn);
      return decidedWords(true, null);
    }
    return send(goOn).then(
      () => decidedWords(true, null),
      (err: unknown) => decidedWords(true, queryError(err, 'metro.box did not answer')),
    );
  };
  const answer = async (approval: string, allow: boolean): Promise<void> => {
    if (host === null || pending === null) throw new Error('This reply is over.');
    await answerTurn(host, pending.id, page.ticket, approval, allow);
  };
  const resend = async (message: ChatMessage): Promise<void> => {
    try {
      rememberSend(message.id, await retryTicket(chat.id, message.id), message.text ?? '', message.files);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) await refreshChat(client, chat.id);
      throw err;
    }
  };
  const retry = async (): Promise<void> => {
    if (pending === null) return;
    if (live.again === 'send') await resend(pending);
    again();
  };
  return { send, decide, answer, retry };
}

interface DockProps {
  agent: AgentFace;
  reply: LiveReply;
  watched: boolean;
  gate: ChatGate;
  status: ServerStatus | undefined;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
}

function Dock({ agent, reply, watched, gate, status, onSend }: DockProps): ReactNode {
  const going = watched && replyGoing(reply.live);
  return (
    <Composer
      placeholder={`Message ${agent.name}`}
      waiting={watched && replyHolds(reply.live)}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      docked
      attach={gate.kind === 'open' && filesAllowed(status)}
      onSend={onSend}
      onStop={going ? reply.stop : undefined}
      stopping={reply.stopping}
    />
  );
}

const pendingOf = (message: ChatMessage | null): Pending | null => (message === null ? null : { id: message.id, at: message.at });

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
  shown: OutboxView;
  worker: string | undefined;
  workers: ChatWorker[];
  agent: AgentFace;
  reply: LiveReply;
  watched: boolean;
  actions: ChatActions;
}

function Center({ page, shown, worker, workers, agent, reply, watched, actions }: CenterProps): ReactNode {
  if (worker !== undefined) return <WorkerBody chat={page.chat.id} worker={worker} workers={workers} live={watched ? reply.live : null} agent={agent} />;
  return (
    <Fragment>
      <Intro chat={page.chat} agent={agent} />
      <Thread messages={shown.messages} keyOf={shown.keyOf} people={page.people} agent={agent} onAnswer={actions.answer} />
      {watched ? (
        <AgentReply
          agent={agent}
          parts={reply.live.parts}
          live={replyGoing(reply.live)}
          settled={reply.live.phase === 'done'}
          state={reply.live.state}
          error={reply.live.error}
          note={<LiveNote live={reply.live} stopError={reply.stopError} onRetry={actions.retry} />}
          onAnswer={actions.answer}
        />
      ) : null}
    </Fragment>
  );
}

function useConversation(page: Page, server: Server | undefined) {
  const host = hostOf(server);
  const status = useBoxStatus(host);
  const pending = unanswered(page.messages);
  const [attempt, setAttempt] = useState(0);
  const reply = useLiveTurn(host, page.chat.id, pendingOf(pending), page.ticket, attempt);
  const watched = pending !== null && host !== null;
  const actions = useChatActions(page, host, pending, reply.live, () => { setAttempt((n) => n + 1); });
  const workers = chatWorkers(page.messages, watched ? reply.live.parts : [], watched && replyGoing(reply.live));
  const outgoing = useOutgoing(page.chat.id);
  useEffect(() => { settleOutgoing(page.chat.id, page.messages); }, [page.chat.id, page.messages]);
  return { host, status, reply, watched, actions, workers, shown: outboxView(page.messages, outgoing) };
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
    <Column weight={1} style={FILL}>
      {top}
      <Row weight={1} align="start">
        <Column weight={1} minWidth={0} style={BELOW_BAR}>
          {narrow && sideOpen ? (
            <SidebarBody {...sidebar} />
          ) : (
            <Fragment>
              <Column weight={1} gap={12} padding={{ x: GUTTER, top: 24, bottom: 24 }}>
                {main}
              </Column>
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
  const { host, status, reply, watched, actions, workers, shown } = useConversation(page, server);
  const agent = faceOf(server, chat.agent);
  const narrow = useIsNarrow();
  const [sideOpen, toggleSide] = useSideOpen(narrow, worker ?? '');
  useStickToBottom(`${worker ?? ''}:${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}`);
  const top = <TopBar chat={chat} agent={agent} worker={workerHeading(worker, workers)} sideOpen={sideOpen} onSide={toggleSide} />;
  const main = <Center page={page} shown={shown} worker={worker} workers={workers} agent={agent} reply={reply} watched={watched} actions={actions} />;
  const dock = worker === undefined ? <Dock agent={agent} reply={reply} watched={watched} gate={chatGate(server, status)} status={status} onSend={actions.send} /> : null;
  const sidebar = { chat, people: page.people, agent, workers, current: worker ?? null, host, status };
  return (
    <ChatBoxContext.Provider value={{ host, agent: chat.agent, live: status?.state === 'live', decide: actions.decide }}>
      <ChatFileContext.Provider value={{ host, chat: chat.id, ticket: page.ticket }}>
        <ChatLayout narrow={narrow} sideOpen={sideOpen} top={top} main={main} dock={dock} sidebar={sidebar} />
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}

export function CenteredSpinner(): ReactNode {
  const palette = useKitPalette();
  return (
    <Column weight={1} align="center" justify="center" accessibilityLabel="Loading">
      <Spinner color={palette.sub} />
    </Column>
  );
}

function ChatFailure({ error, onRetry }: { error: Error; onRetry: () => unknown }): ReactNode {
  return (
    <Column weight={1} align="center" justify="center" padding={{ x: PHONE_PAD }} style={FILL}>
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
  if (error instanceof NotFoundError || (error !== null && data === undefined)) return <ChatFailure error={error} onRetry={refetch} />;
  if (serversError !== null && servers === undefined) return <ChatFailure error={serversError} onRetry={refetchServers} />;
  if (data === undefined || servers === undefined) return <CenteredSpinner />;
  return <Conversation page={data} server={servers.find((s) => s.id === data.chat.agent)} worker={worker} />;
}
