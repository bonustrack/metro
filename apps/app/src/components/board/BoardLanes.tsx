import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from 'react';
import { StyleSheet, type DimensionValue } from 'react-native';
import { List } from '@stage-labs/kit/react-native/list';
import { SortableList, SortableScope } from '@stage-labs/kit/react-native/sortable';
import type { SortMove } from '@stage-labs/kit/sortable';
import type { RowContext } from '../discussions/ChatLine.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { BoardColumnView, type ColumnEdits } from './BoardColumn.js';
import { AddColumn } from './ColumnTitleEdit.js';
import { acceptsColumn, BOARD_GAP, openColumnIndex, revealScrollX, type BoardColumn } from '../../lib/chat-board.js';
import { WEB } from '../../lib/style.js';

const COLUMN_LIST = 'board-columns';
const TOP = 14;

export const laneStyles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  content: { paddingHorizontal: PANE_GUTTER, paddingVertical: TOP, alignItems: 'flex-start' },
  lane: { alignSelf: 'stretch', alignItems: 'flex-start' },
});

interface BoardLanesProps {
  columns: readonly BoardColumn[];
  selected: string | null;
  starting: string | undefined;
  row: RowContext;
  added: string | undefined;
  edits: ColumnEdits | null;
  placeCard: (move: SortMove) => number;
  onDropCard: (move: SortMove) => void;
  onDropColumn: (move: SortMove) => void;
  onNew: (column: BoardColumn) => void;
}

function columnRoom(height: number): DimensionValue | undefined {
  if (WEB) return '100%';
  return height > 0 ? height - 2 * TOP : undefined;
}

export function BoardLanes({ columns, selected, starting, row, added, edits, placeCard, onDropCard, onDropColumn, onNew }: BoardLanesProps): ReactNode {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [openedFrom, setOpenedFrom] = useState<string | null>(null);
  const scroll = useRef<ComponentRef<typeof List>>(null);
  const scrollX = useRef(0);
  const open = starting === undefined ? openColumnIndex(columns, selected, openedFrom) : columns.findIndex((column) => column.id === starting);
  const addedAt = columns.findIndex((column) => column.id === added);
  const toEnd = useRef(false);
  const { width } = frame;
  const reveal = (index: number): void => {
    if (index === -1 || width === 0) return;
    const x = revealScrollX(index, scrollX.current, width, PANE_GUTTER);
    if (x !== scrollX.current) scroll.current?.scrollTo({ x, animated: true });
  };
  useEffect(() => { reveal(open); }, [open, width]);
  useEffect(() => { reveal(addedAt); }, [added, addedAt]);
  return (
    <SortableScope style={laneStyles.fill}>
      <List ref={scroll} direction="horizontal" gap={BOARD_GAP} keyboardShouldPersistTaps="handled" style={laneStyles.fill} contentContainerStyle={laneStyles.content} scrollEventThrottle={16}
        onLayout={(event) => { setFrame({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height }); }}
        onContentSizeChange={() => {
          if (!toEnd.current) return;
          toEnd.current = false;
          scroll.current?.scrollToEnd({ animated: true });
        }}
        onScroll={(event) => { scrollX.current = event.nativeEvent.contentOffset.x; }}>
        <SortableList listId={COLUMN_LIST} group="columns" direction="horizontal" gap={BOARD_GAP} keyboard={false} style={laneStyles.lane} itemIds={columns.map((column) => column.id)} accepts={acceptsColumn} onMove={onDropColumn}>
          {columns.map((column) => (
            <BoardColumnView key={column.id} column={column} selected={selected} row={row} maxHeight={columnRoom(frame.height)} placeCard={placeCard} edits={edits} onDrop={onDropCard} onOpen={() => { setOpenedFrom(column.id); }} onNew={() => { onNew(column); }} />
          ))}
        </SortableList>
        {edits === null ? null : <AddColumn columns={edits.columns} onAdd={edits.add} onOpen={() => { toEnd.current = true; }} />}
      </List>
    </SortableScope>
  );
}
