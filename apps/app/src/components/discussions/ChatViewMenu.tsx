import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuItem, DropdownMenuSeparator, useDropdownMenuText } from '@stage-labs/kit/react-native/menu';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { CHAT_SORT_DIRECTIONS, CHAT_SORT_KEYS, NO_CHAT_LIST_VIEW, type ChatListView, type ChatSortBy, type ChatSortDirection } from '@metro-labs/core/chat-tags';
import { Dropdown } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { TAG_ICONS } from './ChatTags.js';
import { GROUP_BY_CHOICES, GROUP_BY_LABELS } from '../../lib/chat-groups.js';
import { changeChatView, useChatViewQuery } from '../../lib/chat-queries.js';
import { DIRECTION_LABELS, SORT_LABELS } from '../../lib/chat-sort.js';
import { logError } from '../../lib/log.js';

const MENU_WIDTH = 220;
const NO_GROUPING = 'No grouping';

type Page = 'view' | 'grouping' | 'sorting';

const SORT_ICONS: Record<ChatSortBy, IconName> = { status: 'circleDashed', created: 'calendar', updated: 'clock', priority: 'flag' };
const DIRECTION_ICONS: Record<ChatSortDirection, IconName> = { asc: 'arrowUp', desc: 'arrowDown' };

const styles = StyleSheet.create({
  button: { alignSelf: 'stretch', justifyContent: 'center', paddingRight: PANE_GUTTER },
  shown: { paddingLeft: 8 },
  hidden: { display: 'none' },
  menu: { minWidth: MENU_WIDTH },
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
});

export function MenuIcon({ name }: { name: IconName }): ReactNode {
  const palette = useKitPalette();
  return <Icon name={name} size={DROPDOWN_MENU.icon} color={palette.link} />;
}

export function MenuHeading({ text }: { text: string }): ReactNode {
  return (
    <Column padding={{ x: DROPDOWN_MENU.itemPadX, top: DROPDOWN_MENU.itemPadY + 2, bottom: 2 }}>
      <Text size="2xs" color="secondary" style={styles.caps}>{text}</Text>
    </Column>
  );
}

function ValueRow({ icon, label, value, onPress }: { icon: IconName; label: string; value: string; onPress: () => void }): ReactNode {
  const text = useDropdownMenuText();
  return (
    <DropdownMenuItem label={`${label}: ${value}`} icon={<MenuIcon name={icon} />} onPress={onPress}>
      <Text {...text} numberOfLines={1}>
        {label}: <Text {...text} color="secondary">{value}</Text>
      </Text>
    </DropdownMenuItem>
  );
}

function Back({ onPress }: { onPress: () => void }): ReactNode {
  return (
    <>
      <DropdownMenuItem label="View" icon={<MenuIcon name="arrowLeft" />} onPress={onPress} />
      <DropdownMenuSeparator />
    </>
  );
}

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

function ViewMenu({ view, onChange, onClose }: { view: ChatListView; onChange: (next: ChatListView) => void; onClose: () => void }): ReactNode {
  const [page, setPage] = useState<Page>('view');
  const back = (): void => { setPage('view'); };
  const group = (next: ChatListView): void => {
    onClose();
    onChange(next);
  };
  return (
    <View accessibilityRole="menu" accessibilityLabel="View options" style={styles.menu}>
      {page === 'view' ? (
        <>
          <ValueRow icon="layers" label="Group by" value={view.groupBy === null ? NO_GROUPING : GROUP_BY_LABELS[view.groupBy]} onPress={() => { setPage('grouping'); }} />
          <ValueRow icon={DIRECTION_ICONS[view.sort.direction]} label="Sort by" value={SORT_LABELS[view.sort.by]} onPress={() => { setPage('sorting'); }} />
        </>
      ) : (
        <>
          <Back onPress={back} />
          {page === 'grouping' ? <GroupingPage view={view} onPick={group} /> : <SortingPage view={view} onPick={onChange} />}
        </>
      )}
    </View>
  );
}

const sameView = (a: ChatListView, b: ChatListView): boolean => a.groupBy === b.groupBy && a.sort.by === b.sort.by && a.sort.direction === b.sort.direction;

export function ViewButton({ shown, onClose }: { shown: boolean; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const client = useQueryClient();
  const view = useChatViewQuery().data ?? NO_CHAT_LIST_VIEW;
  const change = (next: ChatListView): void => {
    if (!sameView(next, view)) changeChatView(client, next).catch(logError('chat list view'));
  };
  return (
    <Dropdown label="View options" align="start" style={styles.button} onClose={onClose} menu={(close) => <ViewMenu view={view} onChange={change} onClose={close} />}>
      {(lit: boolean) => (
        <View style={shown || lit ? styles.shown : styles.hidden}>
          <Icon name="filter" size={ICON_SIZE.sm} color={lit ? palette.link : palette.sub} />
        </View>
      )}
    </Dropdown>
  );
}
