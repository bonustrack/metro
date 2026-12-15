import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import type { Chat } from '@metro-labs/client/api/chats';
import type { Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { useBar } from '../shell/TopBar.js';
import { CHAT_BAR_PAD, CHAT_TOP_BAR } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatSidebarSkeleton } from './ChatSidebar.js';
import { BELOW_BAR, CenteredSpinner, ChatsBack, FILL, GUTTER, TopBar, faceOf, useSideOpen } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { useChatModelChoice } from '../../lib/chat-choice.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import { useChatEffort } from '../../lib/chat-effort.js';
import { filesAllowed } from '../../lib/chat-files.js';
import { useBoxStatus, useChatsQuery } from '../../lib/chat-queries.js';
import { useIsNarrow } from '../../lib/media.js';
import { WEB } from '../../lib/style.js';

function BareTop(): ReactNode {
  if (useBar() !== null) return null;
  return (
    <Row align="center" padding={{ x: GUTTER, y: CHAT_BAR_PAD }} minHeight={CHAT_TOP_BAR}>
      <ChatsBack />
    </Row>
  );
}

const listedFace = (servers: Server[] | undefined, chat: Chat): AgentFace | null => (servers === undefined ? null : faceOf(servers.find((s) => s.id === chat.agent), chat.agent));

const notYet = (): Promise<void> => Promise.reject(new Error('The chat is still loading.'));

interface Listed {
  chat: Chat;
  agent: AgentFace | null;
  servers: Server[] | undefined;
}

const hostOf = (listed: Listed | null): string | null => listed?.servers?.find((s) => s.id === listed.chat.agent)?.host ?? null;

function OpeningDock({ chat, listed }: { chat: string; listed: Listed | null }): ReactNode {
  const agent = listed?.agent ?? null;
  const host = hostOf(listed);
  const me = activeAccount()?.user.id ?? null;
  const [effort, pickEffort] = useChatEffort(chat);
  const [model, pickModel] = useChatModelChoice(chat);
  const status = useBoxStatus(host);
  return (
    <Composer
      placeholder={agent === null ? 'Ask' : `Ask ${agent.name}`}
      waiting={false}
      locked
      blocked={null}
      docked
      pending
      attach={filesAllowed(status)}
      autoFocus={WEB}
      draft={{ read: () => draftOf(me, chat), keep: (text) => { keepDraft(me, chat, text); } }}
      onSend={notYet}
      footer={<ChatControls agent={listed?.chat.agent ?? null} host={host} status={status} effort={effort} onEffort={pickEffort} model={model} onModel={pickModel} />}
    />
  );
}

interface OpeningProps {
  id: string;
  worker: string | undefined;
  servers: Server[] | undefined;
}

function useListed({ id, worker, servers }: OpeningProps): Listed | null {
  const chat = useChatsQuery().data?.find((one) => one.id === id);
  return chat === undefined || worker !== undefined ? null : { chat, agent: listedFace(servers, chat), servers };
}

function OpeningTop({ listed, sideOpen, onSide }: { listed: Listed | null; sideOpen: boolean; onSide: () => void }): ReactNode {
  if (listed === null) return <BareTop />;
  return <TopBar chat={listed.chat} agent={listed.agent} worker={false} sideOpen={sideOpen} onSide={onSide} />;
}

export function ChatOpening(props: OpeningProps): ReactNode {
  const { id, worker } = props;
  const bar = useBar();
  const narrow = useIsNarrow();
  const [sideOpen, toggleSide] = useSideOpen(narrow, worker ?? '');
  const listed = useListed(props);
  return (
    <Column weight={1} style={bar === null ? FILL : BELOW_BAR}>
      <OpeningTop listed={listed} sideOpen={sideOpen} onSide={toggleSide} />
      <Row weight={1} align={WEB ? 'start' : 'stretch'}>
        <Column weight={1} minWidth={0} style={BELOW_BAR}>
          <CenteredSpinner />
          {worker === undefined ? <OpeningDock chat={id} listed={listed} /> : null}
        </Column>
        {!narrow && sideOpen ? <ChatSidebarSkeleton /> : null}
      </Row>
    </Column>
  );
}
