import { moveAnchor, type SortMove } from '@stage-labs/kit/sortable';
import type { Chat } from '@metro-labs/client/api/chats';
import { DEFAULT_CHAT_BOARD, hasTag, sameTag, tagKey, uniqueTags, type ChatBoardView, type ChatFieldKind, type ChatListView, type ChatSectionKey, type ChatSort, type ChatTagOptions, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { groupKeyOf, NO_GROUP_TITLES, type GroupSectionKey } from './chat-groups.js';
import { orderedSections } from './chat-section-order.js';
import { sortChats } from './chat-sort.js';
import { pickedOf, tagChange, tagNames } from './chat-tags.js';

export const BOARD_GAP = 12;
export const BOARD_COLUMN_WIDTH = 340;

export interface BoardColumn {
  id: GroupSectionKey;
  key: ChatSectionKey;
  name: string | null;
  label: string;
  chats: Chat[];
}

const boardOf = (view: ChatListView): ChatBoardView => view.board ?? DEFAULT_CHAT_BOARD;

export const isBoard = (view: ChatListView): boolean => boardOf(view).on;

export const withBoard = (view: ChatListView, on: boolean): ChatListView => ({ ...view, board: { ...boardOf(view), on } });

export function shownView(view: ChatListView): ChatListView {
  if (!isBoard(view)) return view;
  const { columnBy, sort, filters, fields } = boardOf(view);
  return { ...view, groupBy: columnBy, sort, filters, fields };
}

export function withShownView(view: ChatListView, next: ChatListView): ChatListView {
  if (!isBoard(view)) return next;
  const board = boardOf(view);
  return { ...view, sections: next.sections, board: { on: true, columnBy: next.groupBy ?? board.columnBy, sort: next.sort, filters: next.filters, fields: next.fields } };
}

export const boardSort = (chats: readonly Chat[], sort: ChatSort, options: ChatTagOptions): Chat[] => [...chats.filter((chat) => chat.pinned), ...sortChats(chats.filter((chat) => !chat.pinned), sort, options)];

function columnNames(chats: readonly Chat[], by: ChatFieldKind, options: ChatTagOptions): string[] {
  const listed = tagNames(options, by);
  const used = uniqueTags(chats.flatMap((chat) => pickedOf(chat.tags, by)));
  return [...listed, ...used.filter((name) => !hasTag(listed, name)).sort((a, b) => a.localeCompare(b))];
}

export function boardColumns(chats: readonly Chat[], by: ChatFieldKind, options: ChatTagOptions, sort: ChatSort, order: readonly ChatSectionKey[] = []): BoardColumn[] {
  const sorted = boardSort(chats, sort, options);
  const named = columnNames(chats, by, options).map((name): BoardColumn => ({ id: groupKeyOf(by, name), key: tagKey(name), name, label: name, chats: sorted.filter((chat) => hasTag(pickedOf(chat.tags, by), name)) }));
  const loose = sorted.filter((chat) => pickedOf(chat.tags, by).length === 0);
  const unset = by !== 'label' && (loose.length > 0 || (by === 'status' && named.some((column) => column.chats.length > 0)));
  const columns = unset ? [...named, { id: groupKeyOf(by, null), key: null, name: null, label: NO_GROUP_TITLES[by], chats: loose }] : named;
  return orderedSections(columns, (column) => column.key, order);
}

export function keptCards(columns: readonly BoardColumn[], shown: readonly Chat[]): BoardColumn[] {
  const ids = new Set(shown.map((chat) => chat.id));
  return columns.map((column) => ({ ...column, chats: column.chats.filter((chat) => ids.has(chat.id)) }));
}

export const acceptsCard = (move: SortMove): boolean => move.fromListId !== move.toListId;

export function acceptsColumn(move: SortMove): boolean {
  const target = moveAnchor(move);
  return target !== null && target !== move.itemId;
}

const cardOf = (columns: readonly BoardColumn[], id: string): Chat | undefined => columns.flatMap((column) => column.chats).find((chat) => chat.id === id);

export function cardLanding(columns: readonly BoardColumn[], move: SortMove, sorted: (chats: readonly Chat[]) => Chat[]): number {
  const chat = cardOf(columns, move.itemId);
  const target = columns.find((column) => column.id === move.toListId);
  if (chat === undefined || target === undefined) return move.toIndex;
  return sorted([...target.chats.filter((one) => one.id !== chat.id), chat]).indexOf(chat);
}

export interface CardDrop {
  chat: Chat;
  change: ChatTagsChange;
}

export function cardDrop(columns: readonly BoardColumn[], by: ChatFieldKind, move: SortMove): CardDrop | null {
  const chat = cardOf(columns, move.itemId);
  const from = columns.find((column) => column.id === move.fromListId);
  const to = columns.find((column) => column.id === move.toListId);
  if (chat === undefined || from === undefined || to === undefined || from === to) return null;
  if (by !== 'label') return { chat, change: tagChange(by, to.name === null ? [] : [to.name]) };
  const { name } = to;
  if (name === null) return null;
  return { chat, change: { labels: uniqueTags(chat.tags.labels.map((label) => (sameTag(label, from.name) ? name : label))) } };
}

export function openColumnIndex(columns: readonly BoardColumn[], id: string | null, from: string | null): number {
  const holds = (column: BoardColumn): boolean => column.chats.some((chat) => chat.id === id);
  const preferred = columns.findIndex((column) => column.id === from && holds(column));
  return preferred === -1 ? columns.findIndex(holds) : preferred;
}

export function revealScrollX(index: number, scrollX: number, viewport: number, gutter: number): number {
  const left = index * (BOARD_COLUMN_WIDTH + BOARD_GAP);
  const right = left + BOARD_COLUMN_WIDTH + 2 * gutter - viewport;
  if (scrollX > left) return left;
  return scrollX < right ? Math.min(left, right) : scrollX;
}
