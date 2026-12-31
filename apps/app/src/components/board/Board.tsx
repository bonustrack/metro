import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { SortMove } from '@stage-labs/kit/sortable';
import type { Chat } from '@metro-labs/client/api/chats';
import type { ChatFieldKind, ChatListView, ChatTagOptions } from '@metro-labs/core/chat-tags';
import { ConfirmModal } from '../ConfirmModal.js';
import { useRowContext } from '../discussions/ChatLine.js';
import { useFailedOrder } from '../discussions/SectionDrag.js';
import { matchingChats } from '../jump/jump-entries.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { CardFrame } from './BoardCard.js';
import { useColumnEdits } from './column-edits.js';
import { BoardLanes, laneStyles } from './BoardLanes.js';
import { CARD_GAP, COLUMN_PADDING, ColumnFrame, HEADER_PADDING } from './ColumnFrame.js';
import { BOARD_GAP, boardColumns, boardSort, cardDrop, cardLanding, keptCards, shownView, withBoard, type BoardColumn } from '../../lib/chat-board.js';
import { changeChatTags, changeChatView, useChatViewQuery } from '../../lib/chat-queries.js';
import { droppedSectionOrder } from '../../lib/chat-section-order.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { setNewChatPreset, useChosenPreset } from '../../lib/new-chat-preset.js';
import { queryError } from '../../lib/queries.js';
import { useShownChats } from '../../lib/shown-chats.js';

const CARD_PENDING_HEIGHT = 40;
const COLUMNS_PENDING = [
  { title: 64, cards: [210, 150, 188] },
  { title: 92, cards: [176, 220] },
  { title: 78, cards: [140, 204, 168, 190] },
  { title: 52, cards: [196] },
] as const;

const NO_COLUMNS: Record<ChatFieldKind, string> = {
  project: 'No project yet. Give a chat a project to see it here.',
  status: 'No status yet. Give a chat a status to see it here.',
  priority: 'No priority yet. Give a chat a priority to see it here.',
  label: 'No label yet. Give a chat a label to see it here.',
};

export function BoardSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Row gap={BOARD_GAP} align="start" style={laneStyles.content}>
        {COLUMNS_PENDING.map((column) => (
          <ColumnFrame key={column.title}>
            <Row padding={HEADER_PADDING}><SkeletonText width={column.title} /></Row>
            <Column gap={CARD_GAP} padding={{ right: COLUMN_PADDING }}>
              {column.cards.map((title) => (
                <CardFrame key={title}><Row height={CARD_PENDING_HEIGHT} align="center" padding={{ x: PANE_GUTTER }}><SkeletonText width={title} /></Row></CardFrame>
              ))}
            </Column>
          </ColumnFrame>
        ))}
      </Row>
    </Skeleton>
  );
}

function newChatIn(by: ChatFieldKind, { name }: BoardColumn): void {
  setNewChatPreset(name === null ? null : { kind: by, name });
  go({ kind: 'chat-new' });
}

function BoardNote({ failed, empty }: { failed: string | null; empty: string | null }): ReactNode {
  return (
    <>
      {failed === null ? null : <Column padding={{ x: PANE_GUTTER, top: 12 }}><Text size="xs" color="danger">{failed}</Text></Column>}
      {empty === null ? null : <Column padding={{ x: PANE_GUTTER, top: PANE_GUTTER }}><Text size="xs" color="secondary">{empty}</Text></Column>}
    </>
  );
}

function useStartingColumn(by: ChatFieldKind, columns: readonly BoardColumn[]): string | undefined {
  const preset = useChosenPreset();
  return preset?.kind === by ? columns.find((column) => column.name === preset.name)?.id : undefined;
}

interface BoardProps {
  chats: Chat[];
  view: ChatListView;
  options: ChatTagOptions;
  selected: string | null;
  query?: string;
}

export function Board({ chats, view: current, options, selected, query = '' }: BoardProps): ReactNode {
  const client = useQueryClient();
  const saved = useChatViewQuery().data;
  const [failed, setFailed] = useFailedOrder();
  const view = shownView(withBoard(current, true));
  const by = view.groupBy ?? 'status';
  const row = useRowContext(view, query);
  const visible = matchingChats(useShownChats(chats, view.filters ?? []), row.servers, query);
  const all = boardColumns(chats, by, options, view.sort, view.sections[by]);
  const columns = keptCards(all, visible);
  const starting = useStartingColumn(by, all);
  const fail = (what: string) => (err: unknown): void => {
    logError('chat board')(err);
    setFailed(`${what} ${queryError(err, 'metro.box did not answer.')}`);
  };
  const { edits, added, asked } = useColumnEdits(by, all, setFailed);
  const dropCard = (move: SortMove): void => {
    const drop = cardDrop(columns, by, move);
    if (drop === null) return;
    setFailed(null);
    changeChatTags(client, drop.chat, drop.change).catch(fail('Could not move the chat, so it went back.'));
  };
  const dropColumn = (move: SortMove): void => {
    const order = droppedSectionOrder(view.sections[by], all, move);
    if (order === null || saved === undefined) return;
    setFailed(null);
    changeChatView(client, { ...saved, sections: { ...saved.sections, [by]: order } }).catch(fail('Could not save the new order of the columns, so it went back.'));
  };
  return (
    <Column weight={1} minHeight={0}>
      <BoardNote failed={failed} empty={columns.length === 0 ? NO_COLUMNS[by] : null} />
      {columns.length === 0 && edits === null ? null : (
        <BoardLanes key={by} columns={columns} starting={starting} selected={selected} row={row} added={added} edits={edits} placeCard={(move) => cardLanding(columns, move, (list) => boardSort(list, view.sort, options))} onDropCard={dropCard} onDropColumn={dropColumn} onNew={(column) => { newChatIn(by, column); }} />
      )}
      {asked === null ? null : <ConfirmModal open {...asked} confirmLabel="Delete" busy={false} error={null} />}
    </Column>
  );
}
