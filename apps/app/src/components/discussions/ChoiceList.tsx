import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { SortableItem, SortableList, SortableScope } from '@stage-labs/kit/react-native/sortable';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { movedItems, type SortMove } from '@stage-labs/kit/sortable';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ChoiceRow, ROW_PAD, RowTag, rowHeight } from './MenuParts.js';
import { ZdrBadge, type SettingsRead } from './ModelName.js';
import { accountName, leadAt, offsetOf, type Account, type MenuGroup, type MenuRow, type ModelMenu, type Pane as RowsPane } from '../../lib/chat-model-menu.js';
import { ZDR_SHORT, noMatchLine } from '../../lib/chat-zdr.js';
import type { ListRead } from '../../lib/model-lists.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';

const PLACEHOLDERS = [150, 110, 130] as const;
const RETRY_SLOP = 6;
const STAR_SLOP = 6;
const FAVORITE_LIST = 'model-favorites';

const SWITCH_TAG = 'Switch';

const styles = StyleSheet.create({
  list: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  star: { width: ICON_SIZE.sm, alignItems: 'center', flexShrink: 0 },
  name: { flexShrink: 0, maxWidth: '70%' },
});

interface ListState {
  menu: ModelMenu | null;
  lists: ReadonlyMap<string, ListRead>;
  zdrOnly: boolean;
  at: number | null;
  reveal: boolean;
}

function Line({ text }: { text: string }): ReactNode {
  return (
    <Row padding={{ x: ROW_PAD, y: 10 }}>
      <Text size="sm" color="secondary">{text}</Text>
    </Row>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: (() => void) | null }): ReactNode {
  return (
    <Row align="center" gap={12} wrap padding={{ x: ROW_PAD, y: 8 }}>
      <Text size="sm" color="danger" style={SHRINK}>{text}</Text>
      {onRetry === null ? null : <Button size="sm" color="secondary" label="Retry" hitSlop={RETRY_SLOP} onPress={onRetry} />}
    </Row>
  );
}

function Placeholders({ count, tall }: { count: number; tall: boolean }): ReactNode {
  return (
    <Skeleton>
      {PLACEHOLDERS.slice(0, count).map((width) => (
        <Row key={width} align="center" minHeight={rowHeight(tall)} padding={{ x: ROW_PAD }}>
          <SkeletonText size="sm" width={width} />
        </Row>
      ))}
    </Skeleton>
  );
}

function ActiveRow({ reveal, children }: { reveal: boolean; children: ReactNode }): ReactNode {
  const ref = useRef<View>(null);
  useEffect(() => {
    const node = ref.current;
    if (reveal && Platform.OS === 'web' && typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) node.scrollIntoView({ block: 'nearest' });
  }, [reveal]);
  return <View ref={ref}>{children}</View>;
}

function HeadRow({ text, children = null }: { text: string; children?: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={6} padding={{ x: ROW_PAD, top: 8, bottom: 2 }} accessibilityRole="header">
      <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>{text}</Text>
      {children}
    </Row>
  );
}

function GroupHead({ account, note }: { account: Account; note: boolean }): ReactNode {
  return (
    <Fragment>
      <HeadRow text={accountName(account)}>{account.zdr ? <View style={NO_SHRINK}><ZdrBadge /></View> : null}</HeadRow>
      {account.zdr && note ? (
        <Row padding={{ x: ROW_PAD, bottom: 4 }}>
          <Text size="2xs" color="secondary">{ZDR_SHORT}</Text>
        </Row>
      ) : null}
    </Fragment>
  );
}

export interface RowActions {
  tall: boolean;
  touch: boolean;
  switchOf: (account: string) => string | null;
  onPick: (row: MenuRow) => void;
  onPoint: (at: number) => void;
  onStar: (row: MenuRow) => void;
  onOrder: (rows: MenuRow[]) => void;
}

interface ModelRowProps {
  row: MenuRow;
  at: number;
  state: ListState;
  actions: RowActions;
  starred?: boolean;
}

function Star({ row, shown, onStar }: { row: MenuRow; shown: boolean; onStar: (row: MenuRow) => void }): ReactNode {
  const palette = useKitPalette();
  if (!row.favorite && !shown) return <View style={styles.star} />;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={row.favorite ? `Remove ${row.name} from favorites` : `Add ${row.name} to favorites`} hitSlop={STAR_SLOP} onPress={() => { onStar(row); }} style={styles.star}>
      <Icon name={row.favorite ? 'starFilled' : 'star'} size={ICON_SIZE.sm} color={row.favorite ? palette.text : palette.sub} />
    </Pressable>
  );
}

function RowWords({ row, switches }: { row: MenuRow; switches: string | null }): ReactNode {
  return (
    <>
      <Text size="sm" numberOfLines={1} style={styles.name}>{row.name}</Text>
      {row.main ? <RowTag text="Default" /> : null}
      {row.from === null ? null : <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>{row.from}</Text>}
      {switches === null ? null : <RowTag text={SWITCH_TAG} />}
    </>
  );
}

function ModelRow({ row, at, state, actions, starred = true }: ModelRowProps): ReactNode {
  const active = state.at === at;
  const star = starred ? <Star row={row} shown={actions.touch || active} onStar={actions.onStar} /> : null;
  const switches = actions.switchOf(row.account);
  return (
    <ActiveRow reveal={active && state.reveal}>
      <ChoiceRow label={switches === null ? row.label : `${row.label}, ${switches}`} checked={row.selected} lit={active && !actions.touch} tall={actions.tall} onPress={() => { actions.onPick(row); }}
        onPoint={actions.touch ? undefined : () => { actions.onPoint(at); }} trailing={<>{row.context === '' ? null : <RowTag text={row.context} />}{star}</>}>
        <RowWords row={row} switches={switches} />
      </ChoiceRow>
    </ActiveRow>
  );
}

interface PaneProps {
  group: MenuGroup;
  offset: number;
  waiting: number;
  state: ListState;
  actions: RowActions;
}

function Pane({ group, offset, waiting, state, actions }: PaneProps): ReactNode {
  const pane = group.pane;
  if (pane.kind === 'loading') return <Placeholders count={waiting} tall={actions.tall} />;
  if (pane.kind === 'failed') return <Failed text={`Could not list the models of ${group.account.title}.`} onRetry={state.lists.get(group.account.id)?.retry ?? null} />;
  if (pane.rows.length === 0) return <Line text="No model is listed." />;
  return pane.rows.map((row, index) => <ModelRow key={row.id} row={row} at={offset + index} state={state} actions={actions} />);
}

const favoriteId = (row: MenuRow): string => `${row.account}/${row.id}`;

function FavoriteRows({ rows, state, actions }: { rows: MenuRow[]; state: ListState; actions: RowActions }): ReactNode {
  const palette = useKitPalette();
  const ids = rows.map(favoriteId);
  const onMove = (move: SortMove): void => { actions.onOrder(movedItems(rows, null, move.fromIndex, move.toIndex).source); };
  return (
    <SortableScope>
      <SortableList listId={FAVORITE_LIST} itemIds={ids} indicator="shift" keyboard={false} touchAction="pan-y" onMove={onMove}>
        {rows.map((row, index) => (
          <SortableItem key={favoriteId(row)} itemId={favoriteId(row)}>
            {({ dragging }) => <Column background={dragging ? palette.border : undefined}><ModelRow row={row} at={index} state={state} actions={actions} /></Column>}
          </SortableItem>
        ))}
      </SortableList>
    </SortableScope>
  );
}

function Favorites({ pane, waiting, state, actions }: { pane: RowsPane; waiting: number; state: ListState; actions: RowActions }): ReactNode {
  return (
    <Fragment>
      <HeadRow text="Favorites" />
      {pane.kind === 'models' ? <FavoriteRows rows={pane.rows} state={state} actions={actions} /> : <Placeholders count={waiting} tall={actions.tall} />}
    </Fragment>
  );
}

function Groups({ menu, state, actions, maxHeight }: { menu: ModelMenu; state: ListState; actions: RowActions; maxHeight: number }): ReactNode {
  const waiting = menu.groups.length > 1 ? 2 : 3;
  const frame = StyleSheet.flatten([styles.list, { maxHeight }]);
  return (
    <ScrollView style={frame} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      {menu.favorites === null ? null : <Favorites pane={menu.favorites} waiting={waiting} state={state} actions={actions} />}
      {menu.lead === null ? null : <ModelRow row={menu.lead} at={leadAt(menu)} state={state} actions={actions} starred={false} />}
      {menu.groups.map((group, index) => (
        <Fragment key={group.account.id}>
          {group.head ? <GroupHead account={group.account} note={!menu.searching} /> : null}
          <Pane group={group} offset={offsetOf(menu, index)} waiting={waiting} state={state} actions={actions} />
        </Fragment>
      ))}
    </ScrollView>
  );
}

interface ChoiceListProps {
  read: SettingsRead;
  state: ListState;
  actions: RowActions;
  maxHeight: number;
}

export function ChoiceList({ read, state, actions, maxHeight }: ChoiceListProps): ReactNode {
  if (read.data === undefined && !read.failed) return <Placeholders count={3} tall={actions.tall} />;
  if (read.data === undefined) return <Failed text="Could not read this agent's models." onRetry={read.retry} />;
  const menu = state.menu;
  if (menu === null) return <Line text="No model is set up for this agent yet." />;
  if (menu.noAccount) return <Line text="No account of this agent's Gateway route is signed in." />;
  if (menu.noMatch) return <Line text={noMatchLine(state.zdrOnly)} />;
  return <Groups menu={menu} state={state} actions={actions} maxHeight={maxHeight} />;
}
