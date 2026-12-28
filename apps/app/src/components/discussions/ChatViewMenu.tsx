import { createContext, type ReactNode, useContext, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { DropdownMenuItem, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { CHAT_LIST_FIELDS, CHAT_SORT_DIRECTIONS, CHAT_SORT_KEYS, type ChatListView, type ChatSortBy, type ChatSortDirection } from '@metro-labs/core/chat-tags';
import { DropdownPanels, DropdownTrigger, type MenuPosition, type MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { BAR_ICON_PRESS, BarIcon } from '../shell/PhonePane.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ChatFilterMenu } from './ChatFilterMenu.js';
import { CHAT_FIELD_ICONS } from './ChatRowFields.js';
import { TAG_ICONS } from './ChatTags.js';
import { Back, MenuHeading, MenuIcon, ValueRow } from './ViewMenuParts.js';
import { CHAT_FIELD_LABELS, hasChatField, toggleChatField } from '../../lib/chat-fields.js';
import { GROUP_BY_CHOICES, GROUP_BY_LABELS } from '../../lib/chat-groups.js';
import { changeChatView } from '../../lib/chat-queries.js';
import { DIRECTION_LABELS, SORT_LABELS } from '../../lib/chat-sort.js';
import { useHeldDraft } from '../../lib/use-action.js';

const MENU_WIDTH = 220;
const NO_GROUPING = 'No grouping';

type Page = 'view' | 'grouping' | 'sorting' | 'filter' | 'fields';

const SORT_ICONS: Record<ChatSortBy, IconName> = { status: 'circleDashed', created: 'calendar', updated: 'clock', priority: 'flag' };
const DIRECTION_ICONS: Record<ChatSortDirection, IconName> = { asc: 'arrowUp', desc: 'arrowDown' };

const styles = StyleSheet.create({
  button: { alignSelf: 'stretch', justifyContent: 'center', paddingRight: PANE_GUTTER },
  shown: { paddingLeft: 8 },
  hidden: { display: 'none' },
  menu: { minWidth: MENU_WIDTH },
});

function GroupingPage({ view, onPick }: { view: ChatListView; onPick: (next: ChatListView) => void }): ReactNode {
  return (
    <>
      <MenuHeading text="Group by" />
      {GROUP_BY_CHOICES.map((kind) => (
        <DropdownMenuItem key={kind} label={GROUP_BY_LABELS[kind]} icon={<MenuIcon name={TAG_ICONS[kind]} />} selected={view.groupBy === kind} onPress={() => { onPick({ ...view, groupBy: kind }); }} />
      ))}
      <DropdownMenuItem label={NO_GROUPING} selected={view.groupBy === null} onPress={() => { onPick({ ...view, groupBy: null }); }} />
    </>
  );
}

function SortingPage({ view, onPick }: { view: ChatListView; onPick: (next: ChatListView) => void }): ReactNode {
  const { sort } = view;
  return (
    <>
      <MenuHeading text="Sort by" />
      {CHAT_SORT_KEYS.map((by) => (
        <DropdownMenuItem key={by} label={SORT_LABELS[by]} icon={<MenuIcon name={SORT_ICONS[by]} />} selected={sort.by === by} onPress={() => { onPick({ ...view, sort: { ...sort, by } }); }} />
      ))}
      <DropdownMenuSeparator />
      <MenuHeading text="Direction" />
      {CHAT_SORT_DIRECTIONS.map((direction) => (
        <DropdownMenuItem key={direction} label={DIRECTION_LABELS[direction]} icon={<MenuIcon name={DIRECTION_ICONS[direction]} />} selected={sort.direction === direction}
          onPress={() => { onPick({ ...view, sort: { ...sort, direction } }); }} />
      ))}
    </>
  );
}

function FieldsPage({ view, onPick }: { view: ChatListView; onPick: (next: ChatListView) => void }): ReactNode {
  return (
    <>
      <MenuHeading text="Fields" />
      {CHAT_LIST_FIELDS.map((field) => (
        <DropdownMenuItem key={field} label={CHAT_FIELD_LABELS[field]} icon={<MenuIcon name={CHAT_FIELD_ICONS[field]} />} selected={hasChatField(view.fields, field)}
          onPress={() => { onPick({ ...view, fields: toggleChatField(view.fields, field) }); }} />
      ))}
    </>
  );
}

interface MenuProps {
  view: ChatListView;
  onChange: (next: ChatListView) => void;
  onClose: () => void;
  room: number;
  side: MenuSide;
}

function ViewMenu({ view, onChange, onClose, room, side }: MenuProps): ReactNode {
  const [page, setPage] = useState<Page>('view');
  const back = (): void => { setPage('view'); };
  const group = (next: ChatListView): void => {
    onChange(next);
    onClose();
  };
  return (
    <View accessibilityRole="menu" accessibilityLabel="View options" style={styles.menu}>
      {page === 'view' ? (
        <>
          <ValueRow icon="layers" label="Group by" value={view.groupBy === null ? NO_GROUPING : GROUP_BY_LABELS[view.groupBy]} onPress={() => { setPage('grouping'); }} />
          <ValueRow icon={DIRECTION_ICONS[view.sort.direction]} label="Sort by" value={SORT_LABELS[view.sort.by]} onPress={() => { setPage('sorting'); }} />
          <ValueRow icon="funnel" label="Filter" count={view.filters?.length} onPress={() => { setPage('filter'); }} />
          <ValueRow icon="eye" label="Fields" count={view.fields?.length} onPress={() => { setPage('fields'); }} />
        </>
      ) : page === 'filter' ? (
        <ChatFilterMenu filters={view.filters ?? []} onChange={(filters) => { onChange({ ...view, filters }); }} onBack={back} room={room} side={side} />
      ) : (
        <>
          <Back onPress={back} />
          {page === 'grouping' ? <GroupingPage view={view} onPick={group} /> : page === 'fields' ? <FieldsPage view={view} onPick={onChange} /> : <SortingPage view={view} onPick={onChange} />}
        </>
      )}
    </View>
  );
}

interface Opening {
  id: string;
  position: MenuPosition;
  onClose?: () => void;
}

const Controls = createContext<{ opened?: string; open: (menu: Opening) => void; count: number } | null>(null);

export function ViewOptions({ saved, children }: { saved: ChatListView; children: (view: ChatListView, clear: () => void, error: ReactNode) => ReactNode }): ReactNode {
  const client = useQueryClient();
  const [menu, open] = useState<Opening | null>(null);
  const draft = useHeldDraft<ChatListView>((next) => changeChatView(client, next), 'The view was not saved.', 'chat list view');
  const view = draft.held ?? saved;
  const close = (): void => {
    open(null);
    menu?.onClose?.();
    draft.closed();
  };
  return (
    <Controls.Provider value={{ opened: menu?.id, open, count: view.filters?.length ?? 0 }}>
      {children(view, () => { draft.save({ ...view, filters: [] }); }, draft.error === null ? null : <Column padding={{ x: PANE_GUTTER }}><Text size="xs" color="danger">{draft.error}</Text></Column>)}
      {menu === null ? null : <DropdownPanels position={menu.position} close={close} menu={(_, room, side) => <ViewMenu view={view} onChange={draft.hold} onClose={close} room={room} side={side} />} />}
    </Controls.Provider>
  );
}

const buttonLabel = (count: number): string => (count === 0 ? 'View options' : `View options, ${String(count)} active ${count === 1 ? 'filter' : 'filters'}`);

export function ViewBarButton({ ready }: { ready: boolean }): ReactNode {
  const controls = useContext(Controls);
  if (controls === null) return null;
  return (
    <DropdownTrigger label={buttonLabel(controls.count)} style={BAR_ICON_PRESS} opened={controls.opened === 'bar'} onOpen={(position) => { if (ready) controls.open({ id: 'bar', position }); }}>
      {(lit: boolean) => <BarIcon name="sliders" lit={lit} />}
    </DropdownTrigger>
  );
}

export function ViewButton({ id, first, shown, onClose }: { id: string; first: boolean; shown: boolean; onClose?: () => void }): ReactNode {
  const palette = useKitPalette();
  const controls = useContext(Controls);
  if (controls === null) return null;
  return (
    <DropdownTrigger label={buttonLabel(first ? controls.count : 0)} align="start" style={styles.button} opened={controls.opened === id} onOpen={(position) => { controls.open({ id, position, onClose }); }}>
      {(lit: boolean) => (
        <View style={shown || lit ? styles.shown : styles.hidden}>
          <Icon name="filter" size={ICON_SIZE.sm} color={lit ? palette.link : palette.sub} />
        </View>
      )}
    </DropdownTrigger>
  );
}
