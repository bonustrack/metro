import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, type DimensionValue } from 'react-native';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { List } from '@stage-labs/kit/react-native/list';
import { Row } from '@stage-labs/kit/react-native/row';
import { SortableHandle, SortableItem, SortableList } from '@stage-labs/kit/react-native/sortable';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SortMove } from '@stage-labs/kit/sortable';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import type { RowContext } from '../discussions/ChatLine.js';
import { hideRailTip, underTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { BoardCard } from './BoardCard.js';
import { CARD_GAP, COLUMN_PADDING, ColumnFrame, HEADER_PADDING } from './ColumnFrame.js';
import { RenameTitle, TITLE_LINE, TITLE_SIZE } from './ColumnTitleEdit.js';
import { acceptsCard, type BoardColumn } from '../../lib/chat-board.js';
import { scrollbarWidth } from '../../lib/scrollbar-width.js';
import { GROW, webOnly } from '../../lib/style.js';

const TOUCH = 8;

const styles = StyleSheet.create({
  handle: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  list: { flexShrink: 1, minHeight: 0 },
  cards: { flexGrow: 0, flexShrink: 1 },
  title: { flexShrink: 1, minWidth: 0, lineHeight: TITLE_LINE },
  rename: { flexShrink: 1, minWidth: 0 },
  plus: { padding: TOUCH, margin: -TOUCH },
});

const GUTTER = webOnly({ scrollbarGutter: 'stable' });

function NewChatIn({ label, onPress }: { label: string; onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const name = `New chat in ${label}`;
  const tip = underTip(name);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} style={styles.plus} onPress={() => { hideRailTip(); onPress(); }}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }} onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}>
      <Icon name="plus" size={ICON_SIZE.sm} color={hovered ? palette.link : palette.sub} />
    </Pressable>
  );
}

function ColumnMenu({ label, onDelete }: { label: string; onDelete: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Dropdown label={`Change ${label}`} style={styles.plus} items={[{ label: 'Delete column', icon: 'trash', danger: true, onSelect: onDelete }]}>
      {(lit) => <Icon name="dotsVertical" size={ICON_SIZE.sm} color={lit ? palette.link : palette.sub} />}
    </Dropdown>
  );
}

function ColumnTitle({ label, onPress }: { label: string; onPress: (() => void) | undefined }): ReactNode {
  const title = <Text accessibilityRole="header" size={TITLE_SIZE} fontWeight="semibold" numberOfLines={1} style={styles.title}>{label}</Text>;
  if (onPress === undefined) return title;
  return <Pressable accessibilityRole="button" accessibilityLabel={`Rename ${label}`} style={styles.rename} onPress={onPress}>{title}</Pressable>;
}

export interface ColumnEdits {
  columns: readonly BoardColumn[];
  rename: (from: string, to: string) => void;
  remove: (name: string) => void;
  add: (name: string) => void;
}

interface HeadProps {
  column: BoardColumn;
  edits: ColumnEdits | null;
  onEdit: () => void;
  onNew: () => void;
}

function ColumnHead({ column, edits, onEdit, onNew }: HeadProps): ReactNode {
  const { name, label } = column;
  return (
    <Row align="center" gap={12} padding={{ right: HEADER_PADDING.right }}>
      <SortableHandle style={styles.handle}>
        <Row align="center" gap={8} padding={{ left: HEADER_PADDING.left, y: HEADER_PADDING.y }}>
          <ColumnTitle label={label} onPress={edits === null || name === null ? undefined : onEdit} />
          <Badge label={String(column.chats.length)} color="secondary" variant="soft" />
          <Column style={GROW} />
        </Row>
      </SortableHandle>
      {edits === null || name === null ? null : <ColumnMenu label={label} onDelete={() => { edits.remove(name); }} />}
      <NewChatIn label={label} onPress={onNew} />
    </Row>
  );
}

interface CardsProps {
  column: BoardColumn;
  selected: string | null;
  row: RowContext;
  placeholder: ReactNode;
  onOpen: () => void;
}

function Cards({ column, selected, row, placeholder, onOpen }: CardsProps): ReactNode {
  if (column.chats.length === 0 && placeholder === null) return null;
  const bar = scrollbarWidth();
  const room = { marginRight: Math.min(0, COLUMN_PADDING - bar) };
  return (
    <List gap={CARD_GAP} keyboardShouldPersistTaps="handled" nestedScrollEnabled style={[styles.cards, GUTTER, room]} padding={{ right: Math.max(0, COLUMN_PADDING - bar) }}>
      {column.chats.map((chat) => <BoardCard key={chat.id} chat={chat} selected={chat.id === selected} row={row} onOpen={onOpen} />)}
      {placeholder}
    </List>
  );
}

interface BoardColumnProps extends Omit<CardsProps, 'placeholder'> {
  maxHeight: DimensionValue | undefined;
  placeCard: (move: SortMove) => number;
  edits: ColumnEdits | null;
  onDrop: (move: SortMove) => void;
  onNew: () => void;
}

export function BoardColumnView({ maxHeight, placeCard, edits, onDrop, onNew, ...cards }: BoardColumnProps): ReactNode {
  const { column } = cards;
  const { name } = column;
  const [editing, setEditing] = useState(false);
  const head = editing && edits !== null && name !== null ? (
    <RenameTitle columns={edits.columns} from={name} count={column.chats.length} onRename={(to) => { edits.rename(name, to); }} onClose={() => { setEditing(false); }} />
  ) : (
    <ColumnHead column={column} edits={edits} onEdit={() => { setEditing(true); }} onNew={onNew} />
  );
  const room = { maxHeight };
  return (
    <SortableItem itemId={column.id} handle disabled={editing} style={room}>
      <SortableList listId={column.id} group="cards" itemIds={column.chats.map((chat) => chat.id)} keyboard={false} style={styles.list} accepts={acceptsCard} placeAt={placeCard} onMove={onDrop}>
        {({ over, placeholder }) => (
          <ColumnFrame over={over}>
            {head}
            <Cards {...cards} placeholder={placeholder} />
          </ColumnFrame>
        )}
      </SortableList>
    </SortableItem>
  );
}
