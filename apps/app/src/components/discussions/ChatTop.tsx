import { type ReactNode, useState } from 'react';
import type { ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import type { Chat } from '@metro-labs/client/api/chats';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { Spinner } from '../Spinner.js';
import { PassiveTip } from '../Tip.js';
import { InBar, useBar } from '../shell/TopBar.js';
import { side } from '../ui/edges.js';
import { InlineRename, useRenameEdit, type RenameEdit } from '../ui/InlineRename.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE, CHAT_BAR_PAD, CHAT_TOP_BAR, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatMenu, useRenameChat } from './ChatMenu.js';
import { FEED_GUTTER } from './FeedColumn.js';
import { useWorkerAt } from './WorkerPath.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { workerBack } from '../../lib/swipe-back.js';
import { SHRINK, webOnly } from '../../lib/style.js';

export const faceOf = (server: Server | undefined, fallback: string): AgentFace => ({
  name: server === undefined ? 'Agent' : serverLabel(server),
  seed: server === undefined ? fallback : agentSeed(server),
  avatar: server?.avatar ?? null,
});

export const GUTTER = FEED_GUTTER;

export const TOP_BAR = webOnly({ position: 'sticky', top: 0, zIndex: 3 });
const TITLE_INPUT = { flex: 1, fontFamily: fontName.sans, fontSize: FONT_SIZE.xl } as const;
export const FILL = webOnly({ minHeight: '100vh' });
export const BELOW_BAR = webOnly({ minHeight: `calc(100vh - ${String(CHAT_TOP_BAR)}px)` });

export const useFill = (): ViewStyle => (useBar() === null ? FILL : BELOW_BAR);
const SIDE_KEY = 'metro.chat.side';

const titleOf = (chat: Chat): string => (chat.title === '' ? 'Chat' : chat.title);

export function useSideOpen(narrow: boolean, page: string): [boolean, () => void] {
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
  agent: AgentFace | null;
  worker: boolean;
  sideOpen: boolean;
  onSide: () => void;
}

export function ChatsBack(): ReactNode {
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

const PUBLIC = 'Public: anyone with the link can read this chat';

function PublicMark(): ReactNode {
  const palette = useKitPalette();
  return (
    <PassiveTip label={PUBLIC} below>
      <Row accessible accessibilityRole="image" accessibilityLabel={PUBLIC}>
        <Icon name="globe" size={ICON_SIZE.md} color={palette.sub} />
      </Row>
    </PassiveTip>
  );
}

function Face({ agent }: { agent: AgentFace | null }): ReactNode {
  if (agent !== null) return <AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} />;
  return (
    <Skeleton>
      <SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />
    </Skeleton>
  );
}

function WorkerHead({ chat }: { chat: string }): ReactNode {
  const at = useWorkerAt();
  const up = at.path.slice(0, -1);
  const back = (): void => {
    go(workerBack(chat, at.path.join('/')));
  };
  return (
    <>
      <RoundButton ghost label={up.length === 0 ? 'Back to the chat' : 'Back to the worker'} icon="arrowLeft" onPress={back} />
      <Text size="xl" numberOfLines={1} style={SHRINK}>{at.current?.title ?? 'Worker'}</Text>
    </>
  );
}

function ChatHead({ chat, agent, edit }: { chat: Chat; agent: AgentFace | null; edit: RenameEdit }): ReactNode {
  return (
    <>
      <ChatsBack />
      <Face agent={agent} />
      <ChatTitle chat={chat} edit={edit} />
      {chat.public ? <PublicMark /> : null}
    </>
  );
}

export function TopBar({ chat, agent, worker, sideOpen, onSide }: TopBarProps): ReactNode {
  const palette = useKitPalette();
  const edit = useRenameEdit();
  const bar = useBar();
  const title = worker ? <WorkerHead chat={chat.id} /> : <ChatHead chat={chat} agent={agent} edit={edit} />;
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

export function CenteredSpinner(): ReactNode {
  return (
    <Column weight={1} align="center" justify="center" accessibilityLabel="Loading">
      <Spinner />
    </Column>
  );
}
