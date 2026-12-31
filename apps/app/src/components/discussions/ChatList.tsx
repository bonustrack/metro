import { type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Chat } from '@metro-labs/client/api/chats';
import { NO_CHAT_LIST_VIEW, NO_TAG_OPTIONS, type ChatGroupBy, type ChatListView, type ChatTagOptions } from '@metro-labs/core/chat-tags';
import { Board, BoardSkeleton } from '../board/Board.js';
import { ErrorState } from '../ui/ErrorState.js';
import { LineRowSkeleton } from '../ui/LineRow.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, PANE_GUTTER } from '../ui/sizes.js';
import { PaneScroll } from '../shell/ListPane.js';
import { BAR_GAP, BAR_ICON_PRESS, BarIcon, PhonePane } from '../shell/PhonePane.js';
import { hideRailTip, underTip } from '../shell/RailTip.js';
import { matchingChats } from '../jump/jump-entries.js';
import { ChatBar, ChatSearchField, OtherMatches } from './PhoneChatTop.js';
import { ChatLine, type RowContext, useRowContext } from './ChatLine.js';
import { useHover } from '../ui/hover.js';
import { ViewOptions } from './ChatViewMenu.js';
import { HEAD_BOTTOM, HEAD_TOP, SectionHead } from './ChatSectionHead.js';
import { PinList } from './PinDrag.js';
import { SectionItem, SectionList, sectionHandle, useFailedOrder } from './SectionDrag.js';
import { UnreadFilter } from './UnreadFilter.js';
import { useBoardShown } from '../../lib/board-shown.js';
import { isBoard, shownView, withBoard } from '../../lib/chat-board.js';
import { useChatSearch } from '../../lib/chat-search.js';
import { chatListSections, type ChatListSection } from '../../lib/chat-groups.js';
import { useChatsQuery, useChatViewQuery, useTagOptionsQuery } from '../../lib/chat-queries.js';
import { openJump } from '../../lib/jump-store.js';
import { tokensOf } from '../../lib/jump.js';
import { useKeptUnread } from '../../lib/kept-unread.js';
import { toggleChatSection, useCollapsedSections } from '../../lib/chat-sections.js';
import { unreadCount, unreadRows, useShownChats } from '../../lib/shown-chats.js';
import { useUnreadOnly } from '../../lib/unread-filter.js';
import { useIsNarrow } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';

const LIST_TOP = 8;
const LABEL_PENDING = 52;
const ROWS_PENDING = [
  { title: 216, time: 22 },
  { title: 172, time: 29 },
  { title: 236, time: 20 },
  { title: 128, time: 27 },
  { title: 200, time: 23 },
  { title: 92, time: 29 },
  { title: 184, time: 20 },
  { title: 148, time: 22 },
] as const;

function SectionFrame({ label, children }: { label: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Column>
      <Column padding={{ x: PANE_GUTTER, top: HEAD_TOP, bottom: HEAD_BOTTOM }}>{label}</Column>
      {children}
    </Column>
  );
}

function SectionRows({ section, selected, collapsed, row }: { section: ChatListSection; selected: string | null; collapsed: boolean; row: RowContext }): ReactNode {
  if (collapsed) return null;
  const sortable = section.id === 'pinned' && section.chats.length > 1;
  const rows = section.chats.map((chat) => <ChatLine key={chat.id} chat={chat} selected={chat.id === selected} sortable={sortable} row={row} />);
  return sortable ? <PinList ids={section.chats.map((chat) => chat.id)}>{rows}</PinList> : rows;
}

function Section({ section, selected, movable = false, searching, row }: { section: ChatListSection; selected: string | null; movable?: boolean; searching: boolean; row: RowContext }): ReactNode {
  const collapsed = useCollapsedSections().has(section.id) && !searching;
  const [hovered, hover] = useHover();
  return (
    <View onPointerEnter={hover.onHoverIn} onPointerMove={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <SectionHead label={section.label} pinned={section.id === 'pinned'} collapsed={collapsed} count={section.chats.length}
        unread={collapsed && unreadCount(section.chats) > 0}
        working={section.chats.some((chat) => chat.activity === 'working')}
        sectionHovered={hovered} onToggle={() => { toggleChatSection(section.id); }}
        wrapToggle={movable ? sectionHandle : undefined} />
      <SectionRows section={section} selected={selected} collapsed={collapsed} row={row} />
    </View>
  );
}

function Sections({ sections, by, selected, searching, row }: { sections: readonly ChatListSection[]; by: ChatGroupBy; selected: string | null; searching: boolean; row: RowContext }): ReactNode {
  const [failed, setFailed] = useFailedOrder();
  const groups = sections.filter((section) => section.id !== 'pinned');
  const shown = (section: ChatListSection, movable = false): ReactNode => <Section key={section.id} section={section} selected={selected} movable={movable} searching={searching} row={row} />;
  return (
    <Column>
      {failed === null ? null : (
        <Column padding={{ x: PANE_GUTTER, bottom: 12 }}>
          <Text size="xs" color="danger">{`Could not save the new order of the sections, so it went back. ${failed}`}</Text>
        </Column>
      )}
      {sections.filter((section) => section.id === 'pinned').map((section) => shown(section))}
      {by !== null && groups.length > 1 ? (
        <SectionList by={by} sections={groups} onFailed={setFailed}>
          {groups.map((section) => <SectionItem key={section.id} id={section.id}>{shown(section, true)}</SectionItem>)}
        </SectionList>
      ) : (
        groups.map((section) => shown(section))
      )}
    </Column>
  );
}

interface ListView extends ChatListView {
  options: ChatTagOptions;
}

function useListView(): ListView | null {
  const view = useChatViewQuery();
  const options = useTagOptionsQuery();
  if (view.data === undefined) return view.isFetched ? { ...NO_CHAT_LIST_VIEW, options: NO_TAG_OPTIONS } : null;
  if (view.data.groupBy === null && view.data.sort.by !== 'status' && !isBoard(view.data)) return { ...view.data, options: NO_TAG_OPTIONS };
  if (options.data === undefined) return options.isFetched ? { ...view.data, options: NO_TAG_OPTIONS } : null;
  return { ...view.data, options: options.data };
}

function ChatsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <SectionFrame label={<SkeletonText size="2xs" width={LABEL_PENDING} />}>
        {ROWS_PENDING.map((row) => <LineRowSkeleton key={row.title} title={row.title} trailing={<SkeletonText size="3xs" width={row.time} />} />)}
      </SectionFrame>
    </Skeleton>
  );
}

interface ResultsProps {
  chats: Chat[];
  view: ChatListView;
  options: ChatTagOptions;
  selected: string | null;
  query?: string;
  clear: () => void;
}

function NoChats({ filtered, clear }: { filtered: boolean; clear: () => void }): ReactNode {
  if (!filtered) return (
    <Column padding={{ x: PANE_GUTTER, top: HEAD_TOP }}>
      <Text size="xs" color="secondary">No chat yet.</Text>
    </Column>
  );
  return (
    <Column gap={10} padding={{ top: HEAD_TOP }}>
      <Column padding={{ x: PANE_GUTTER }}><Text size="xs" color="secondary">No chats match.</Text></Column>
      <Row padding={{ x: PANE_GUTTER }}><Button color="secondary" size="sm" label="Clear filters" onPress={clear} /></Row>
    </Column>
  );
}

function Results({ chats, view: current, options, selected, query = '', clear }: ResultsProps): ReactNode {
  const view = shownView(withBoard(current, false));
  const filters = view.filters ?? [];
  const row = useRowContext(view, query);
  const shown = useShownChats(chats, filters);
  const unread = unreadRows(shown, selected, useKeptUnread());
  const unreadOnly = useUnreadOnly(unread.length > 0);
  const searching = query !== '';
  if (shown.length === 0 && !searching) return <NoChats filtered={filters.length > 0} clear={clear} />;
  const listed = matchingChats(unreadOnly ? unread : shown, row.servers, query);
  const order = view.groupBy === null ? [] : view.sections[view.groupBy];
  return (
    <Column>
      {unread.length > 0 ? <UnreadFilter on={unreadOnly} /> : null}
      <Sections sections={chatListSections(listed, view.groupBy, options, view.sort, order)} by={view.groupBy} selected={selected} searching={searching} row={row} />
      {searching ? <OtherMatches query={query} listed={listed} /> : null}
    </Column>
  );
}

function Body({ view, pending, children }: { view: ListView | null; pending: ReactNode; children: (chats: Chat[]) => ReactNode }): ReactNode {
  const { data, error, refetch } = useChatsQuery();
  if (error !== null && data === undefined)
    return (
      <Column padding={{ x: PANE_GUTTER, top: 22 }}>
        <ErrorState title="Could not load the chats" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />
      </Column>
    );
  return data === undefined || view === null ? pending : children(data);
}

function SearchButton(): ReactNode {
  const [lit, hover] = useHover();
  const tip = underTip('Search');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Search" style={BAR_ICON_PRESS} onPress={() => { hideRailTip(); openJump(); }}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }} onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}>
      <BarIcon name="search" lit={lit} />
    </Pressable>
  );
}

interface FrameProps {
  query: string;
  ready: boolean;
  fixed: boolean;
  children: ReactNode;
}

function ChatsFrame({ query, ready, fixed, children }: FrameProps): ReactNode {
  const palette = useKitPalette();
  if (useIsNarrow())
    return (
      <PhonePane fixed={fixed} actions={<ChatBar ready={ready} />}>
        <ChatSearchField query={query} />
        {children}
      </PhonePane>
    );
  return (
    <Column weight={1} minHeight={0}>
      <Row height={CHAT_TOP_BAR} align="center" justify="spaceBetween" padding={{ x: PANE_GUTTER }} surface="toolbar" border={{ bottom: side(palette.border) }}>
        <SearchButton />
        <Row align="center" gap={BAR_GAP}><ChatBar ready={ready} /></Row>
      </Row>
      {fixed ? children : <PaneScroll top={LIST_TOP}>{children}</PaneScroll>}
    </Column>
  );
}

export function ChatList({ selected = null }: { selected?: string | null }): ReactNode {
  const view = useListView();
  const board = useBoardShown();
  const typed = useChatSearch();
  const narrow = useIsNarrow();
  const query = !narrow || tokensOf(typed).length === 0 ? '' : typed;
  const { options, ...saved } = view ?? { ...NO_CHAT_LIST_VIEW, options: NO_TAG_OPTIONS };
  return (
    <ViewOptions saved={saved}>
      {(current, clear, error) => (
        <ChatsFrame query={typed} ready={view !== null} fixed={board}>
          {error}
          <Body view={view} pending={board ? <BoardSkeleton /> : <ChatsSkeleton />}>
            {(chats) => board ? <Board chats={chats} view={current} options={options} selected={selected} query={query} /> : <Results chats={chats} view={current} options={options} selected={selected} query={query} clear={clear} />}
          </Body>
        </ChatsFrame>
      )}
    </ViewOptions>
  );
}
