import { type ReactNode, useState } from 'react';
import type { ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import type { Chat } from '@metro-labs/client/api/chats';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { Spinner } from '../Spinner.js';
import { PassiveTip } from '../Tip.js';
import { underTip } from '../shell/RailTip.js';
import { InBar, useBar } from '../shell/TopBar.js';
import { side } from '../ui/edges.js';
import { InlineRename, useRenameEdit, type RenameEdit } from '../ui/InlineRename.js';
import { RoundButton } from '../ui/RoundButton.js';
import { CHAT_BAR_PAD, CHAT_TOP_BAR, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatMenu, useRenameChat } from './ChatMenu.js';
import { FEED_GUTTER } from './FeedColumn.js';
import { useWorkerAt } from './WorkerPath.js';
import { keepSideOpen, sideKeptOpen } from '../../lib/chat-side-view.js';
import { useIsNarrow, useIsStacked } from '../../lib/media.js';
import { belowBanner, NO_SHRINK, screenLess, SHRINK, webOnly } from '../../lib/style.js';
import { workerUp } from '../../lib/swipe-back.js';
import { useWorkerNav } from '../../lib/worker-nav.js';

export const faceOf = (server: Server | undefined, fallback: string): AgentFace => ({
  name: server === undefined ? 'Agent' : serverLabel(server),
  seed: server === undefined ? fallback : agentSeed(server),
  avatar: server?.avatar ?? null,
});

export const GUTTER = FEED_GUTTER;

const TOP_BAR = webOnly({ position: 'sticky', top: belowBanner(), zIndex: 3 });
const TITLE_INPUT = { flex: 1, fontFamily: fontName.sans, fontSize: FONT_SIZE.xl } as const;
export const FILL = webOnly({ minHeight: screenLess() });
export const BELOW_BAR = webOnly({ minHeight: screenLess(CHAT_TOP_BAR) });

export const useFill = (): ViewStyle => (useBar() === null ? FILL : BELOW_BAR);
const ACTION_GAP = 6;
export const CRUMB_GAP = 8;
const PROJECT_NARROW_MAX = 140;
const PROJECT_NARROW = { flexShrink: 0, maxWidth: PROJECT_NARROW_MAX } as const;

const detailsWords = (open: boolean): string => (open ? 'Hide details' : 'Show details');

export const titleOf = (chat: Chat): string => (chat.title === '' ? 'Chat' : chat.title);

export function useSideOpen(narrow: boolean, page: string): [boolean, () => void] {
  const [wide, setWide] = useState(sideKeptOpen);
  const [phoneOn, setPhoneOn] = useState<string | null>(null);
  const toggle = (): void => {
    if (narrow) {
      setPhoneOn(phoneOn === page ? null : page);
      return;
    }
    const next = !wide;
    keepSideOpen(next);
    setWide(next);
  };
  return [narrow ? phoneOn === page : wide, toggle];
}

interface SideToggle {
  sideOpen: boolean;
  onSide: () => void;
}

interface TopBarProps extends SideToggle {
  chat: Chat;
  worker: boolean;
  onSearch?: () => void;
  onPhoneBrowser?: () => void;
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

export function WorkerHead({ chat }: { chat: string }): ReactNode {
  const at = useWorkerAt();
  const nav = useWorkerNav(chat);
  const up = workerUp(at.path.join('/'));
  return (
    <>
      <RoundButton ghost label={up === undefined ? 'Back to the chat' : 'Back to the worker'} icon="arrowLeft" onPress={() => { nav.open(up); }} />
      <Text size="xl" numberOfLines={1} style={SHRINK}>{at.current?.title ?? 'Worker'}</Text>
    </>
  );
}

function ProjectCrumb({ name }: { name: string }): ReactNode {
  const stacked = useIsStacked();
  return (
    <>
      <Text size="xl" color="secondary" numberOfLines={1} style={stacked ? PROJECT_NARROW : NO_SHRINK}>{name}</Text>
      <Text size="xl" color="secondary" style={NO_SHRINK} accessibilityElementsHidden importantForAccessibility="no">/</Text>
    </>
  );
}

function ChatHead({ chat, edit }: { chat: Chat; edit: RenameEdit }): ReactNode {
  const project = chat.tags.project;
  const editing = edit.draft !== null;
  return (
    <>
      <ChatsBack />
      <Row align="center" gap={CRUMB_GAP} weight={editing ? 1 : undefined} minWidth={0} style={editing ? undefined : SHRINK}>
        {project === null || project === '' ? null : <ProjectCrumb name={project} />}
        <ChatTitle chat={chat} edit={edit} />
      </Row>
      {chat.public ? <PublicMark /> : null}
    </>
  );
}

export function TopFrame({ title, action }: { title: ReactNode; action: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column background={palette.bg} border={{ bottom: side(palette.border) }} style={TOP_BAR}>
      <Row align="center" gap={10} padding={{ x: GUTTER, y: CHAT_BAR_PAD }}>
        {title}
        <Column weight={1} />
        {action}
      </Row>
    </Column>
  );
}

export function ChatBar({ title, sideOpen, onSide, children }: SideToggle & { title: ReactNode; children: ReactNode }): ReactNode {
  const bar = useBar();
  const actions = (
    <Row align="center" gap={ACTION_GAP}>
      <RoundButton ghost label={detailsWords(sideOpen)} icon="sidebar" tip={underTip(detailsWords(sideOpen))} onPress={onSide} />
      {children}
    </Row>
  );
  if (bar !== null) return <InBar title={title} action={actions} />;
  return <TopFrame title={title} action={actions} />;
}

export function TopBar({ chat, worker, onSearch, onPhoneBrowser, ...side }: TopBarProps): ReactNode {
  const edit = useRenameEdit();
  return (
    <ChatBar title={worker ? <WorkerHead chat={chat.id} /> : <ChatHead chat={chat} edit={edit} />} {...side}>
      <ChatMenu chat={chat} onSearch={onSearch} onPhoneBrowser={onPhoneBrowser} onRename={() => { edit.set(titleOf(chat)); }} />
    </ChatBar>
  );
}

export function CenteredSpinner(): ReactNode {
  return (
    <Column weight={1} align="center" justify="center" accessibilityLabel="Loading">
      <Spinner />
    </Column>
  );
}
