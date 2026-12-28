import { memo, type ReactNode, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { Chat } from '@metro-labs/client/api/chats';
import type { Organization } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { NO_CHAT_LIST_VIEW, NO_TAG_OPTIONS, type ChatGroupBy, type ChatListField, type ChatListView, type ChatTagOptions } from '@metro-labs/core/chat-tags';
import { routeHash } from '@metro-labs/client/route';
import { PointMenu } from '../Dropdown.js';
import { ErrorState } from '../ui/ErrorState.js';
import { LineRowSkeleton } from '../ui/LineRow.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { NavRow } from '../ui/NavRow.js';
import { ListPane } from '../shell/ListPane.js';
import { PhonePane } from '../shell/PhonePane.js';
import { matchingChats } from '../jump/jump-entries.js';
import { ChatBar, ChatSearchField, OtherMatches } from './PhoneChatTop.js';
import { useChatActions, useRenameChat } from './ChatMenu.js';
import { ChatRow } from './ChatRow.js';
import { titleOf } from './ChatTop.js';
import { useRenameEdit } from '../ui/InlineRename.js';
import { useHover } from '../ui/hover.js';
import { ViewButton, ViewOptions } from './ChatViewMenu.js';
import { HEAD_BOTTOM, HEAD_TOP, SectionHead } from './ChatSectionHead.js';
import { PinItem, PinList } from './PinDrag.js';
import { SectionItem, SectionList, sectionHandle, useFailedOrder } from './SectionDrag.js';
import { UnreadFilter } from './UnreadFilter.js';
import { useDraftMap } from '../../lib/chat-drafts.js';
import { useChatSearch } from '../../lib/chat-search.js';
import { hasChatField } from '../../lib/chat-fields.js';
import { chatListSections, type ChatListSection } from '../../lib/chat-groups.js';
import { useChatPreviews, useChatsQuery, useChatViewQuery, useTagOptionsQuery } from '../../lib/chat-queries.js';
import { openJump } from '../../lib/jump-store.js';
import { tokensOf } from '../../lib/jump.js';
import { useKeptUnread } from '../../lib/kept-unread.js';
import { toggleChatSection, useCollapsedSections } from '../../lib/chat-sections.js';
import { unreadCount, unreadRows, useShownChats } from '../../lib/shown-chats.js';
import { useUnreadOnly } from '../../lib/unread-filter.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';

export type ChatNav = 'new-chat' | 'scheduled' | null;

const NAV_GAP = 10;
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

interface RowContext {
  query: string;
  fields?: readonly ChatListField[];
  drafts: Readonly<Record<string, string>>;
  me: string | null;
  org?: Organization;
  servers?: readonly Server[];
}

const ChatLine = memo(function ChatLine({ chat, selected, sortable = false, row: context }: { chat: Chat; selected: boolean; sortable?: boolean; row: RowContext }): ReactNode {
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const edit = useRenameEdit();
  const rename = useRenameChat(chat);
  const [saving, setSaving] = useState<string | null>(null);
  const save = rename === undefined ? undefined : async (name: string): Promise<void> => {
    setSaving(name);
    await rename(name).finally(() => { setSaving(null); });
  };
  const { items, dialogs } = useChatActions(chat, selected, () => { edit.set(titleOf(chat)); });
  const row = (
    <ChatRow chat={chat} title={saving ?? titleOf(chat)} query={context.query} fields={context.fields} draft={context.drafts[chat.id]} me={context.me} org={context.org} servers={context.servers}
      selected={selected || menuAt !== null} href={routeHash({ kind: 'chat', id: chat.id })} onContextMenu={setMenuAt}
      rename={save === undefined ? undefined : { edit, label: 'Rename this chat', onRename: save }} />
  );
  return (
    <>
      {sortable ? <PinItem id={chat.id} onHold={setMenuAt}>{row}</PinItem> : row}
      {menuAt === null ? null : <PointMenu at={menuAt} items={items} onClose={() => { setMenuAt(null); }} />}
      {dialogs}
    </>
  );
});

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

function Section({ section, selected, first, movable = false, searching, row }: { section: ChatListSection; selected: string | null; first: boolean; movable?: boolean; searching: boolean; row: RowContext }): ReactNode {
  const collapsed = useCollapsedSections().has(section.id) && !searching;
  const narrow = useIsNarrow();
  const touch = useIsTouch();
  const [hovered, hover] = useHover();
  return (
    <View onPointerEnter={hover.onHoverIn} onPointerMove={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <SectionHead label={section.label} pinned={section.id === 'pinned'} collapsed={collapsed} count={section.chats.length}
        unread={collapsed && unreadCount(section.chats) > 0}
        working={section.chats.some((chat) => chat.activity === 'working')}
        sectionHovered={hovered} onToggle={() => { toggleChatSection(section.id); }} action={narrow || (touch && !first) ? null : <ViewButton id={section.id} first={first} shown={touch || hovered} onClose={hover.onHoverOut} />}
        wrapToggle={movable ? sectionHandle : undefined} />
      <SectionRows section={section} selected={selected} collapsed={collapsed} row={row} />
    </View>
  );
}

function Sections({ sections, by, selected, searching, row }: { sections: readonly ChatListSection[]; by: ChatGroupBy; selected: string | null; searching: boolean; row: RowContext }): ReactNode {
  const [failed, setFailed] = useFailedOrder();
  const first = sections[0]?.id;
  const groups = sections.filter((section) => section.id !== 'pinned');
  const shown = (section: ChatListSection, movable = false): ReactNode => <Section key={section.id} section={section} selected={selected} first={section.id === first} movable={movable} searching={searching} row={row} />;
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
  if (view.data.groupBy === null && view.data.sort.by !== 'status') return { ...view.data, options: NO_TAG_OPTIONS };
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
  const narrow = useIsNarrow();
  if (!filtered) return (
    <Column padding={{ x: PANE_GUTTER, top: HEAD_TOP }}>
      <Text size="xs" color="secondary">No chat yet.</Text>
    </Column>
  );
  return (
    <Column gap={10} padding={{ top: HEAD_TOP }}>
      <Row align="center" padding={{ left: PANE_GUTTER }}>
        <Column weight={1}><Text size="xs" color="secondary">No chats match.</Text></Column>
        {narrow ? null : <ViewButton id="empty" first shown />}
      </Row>
      <Row padding={{ x: PANE_GUTTER }}><Button color="secondary" size="sm" label="Clear filters" onPress={clear} /></Row>
    </Column>
  );
}

function useRowContext(view: ChatListView, query: string): RowContext {
  const showLastMessage = hasChatField(view.fields, 'lastMessage');
  useChatPreviews(showLastMessage);
  const draftMap = useDraftMap(showLastMessage);
  const org = useOrganizationQuery().data;
  const servers = useServersQuery().data;
  const me = activeAccount()?.user.id ?? null;
  return useMemo(() => ({ query, fields: view.fields, drafts: draftMap, me, org, servers }), [query, view.fields, draftMap, me, org, servers]);
}

function Results({ chats, view, options, selected, query = '', clear }: ResultsProps): ReactNode {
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

function Body({ view, children }: { view: ListView | null; children: (chats: Chat[], view: ListView) => ReactNode }): ReactNode {
  const { data, error, refetch } = useChatsQuery();
  if (error !== null && data === undefined)
    return (
      <Column padding={{ x: PANE_GUTTER, top: 22 }}>
        <ErrorState title="Could not load the chats" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />
      </Column>
    );
  return data === undefined || view === null ? <ChatsSkeleton /> : children(data, view);
}

function PhoneChats({ view, selected }: { view: ListView | null; selected: string | null }): ReactNode {
  const { options, ...saved } = view ?? { ...NO_CHAT_LIST_VIEW, options: NO_TAG_OPTIONS };
  const typed = useChatSearch();
  const query = tokensOf(typed).length === 0 ? '' : typed;
  return (
    <ViewOptions saved={saved}>
      {(current, clear, error) => (
        <PhonePane actions={<ChatBar ready={view !== null} />}>
          <ChatSearchField query={typed} />
          {error}
          <Body view={view}>{(chats) => <Results chats={chats} view={current} options={options} selected={selected} query={query} clear={clear} />}</Body>
        </PhonePane>
      )}
    </ViewOptions>
  );
}

export function ChatList({ selected = null, nav = null }: { selected?: string | null; nav?: ChatNav }): ReactNode {
  const view = useListView();
  if (useIsNarrow()) return <PhoneChats view={view} selected={selected} />;
  return (
    <ListPane title="Chats" home={{ label: 'Metro', to: routeHash({ kind: 'chat-home' }) }}>
      <Column gap={NAV_GAP}>
        <Column>
          <NavRow title="New chat" icon="compose" selected={nav === 'new-chat'} href={routeHash({ kind: 'chat-home' })} />
          <NavRow title="Search" icon="search" onPress={openJump} />
          <NavRow title="Scheduled" icon="clock" selected={nav === 'scheduled'} href={routeHash({ kind: 'org-scheduled' })} />
        </Column>
        <Body view={view}>
          {(chats, { options, ...saved }) => (
            <ViewOptions saved={saved}>
              {(current, clear, error) => <>{error}<Results chats={chats} view={current} options={options} selected={selected} clear={clear} /></>}
            </ViewOptions>
          )}
        </Body>
      </Column>
    </ListPane>
  );
}
