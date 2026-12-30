import { describe, expect, test } from 'bun:test';
import { sortMove, type SortMove } from '@stage-labs/kit/sortable';
import type { Chat } from '@metro-labs/client/api/chats';
import { NO_CHAT_LIST_VIEW, NO_CHAT_TAGS, type ChatFieldKind, type ChatListView, type ChatSectionKey, type ChatTagOptions, type ChatTags } from '@metro-labs/core/chat-tags';
import { acceptsCard, BOARD_COLUMN_WIDTH, BOARD_GAP, boardColumns, boardSort, cardDrop, cardLanding, isBoard, keptCards, openColumnIndex, revealScrollX, shownView, withBoard, withShownView, type BoardColumn } from '../src/lib/chat-board.ts';
import { droppedSectionOrder } from '../src/lib/chat-section-order.ts';
import { startTags } from '../src/lib/new-chat-preset.ts';

const chat = (id: string, tags: Partial<ChatTags> = {}, more: Partial<Chat> = {}): Chat => ({ id, title: id, pinned: false, createdAt: 0, updatedAt: 0, tags: { ...NO_CHAT_TAGS, ...tags }, ...more }) as Chat;

const OPTIONS: ChatTagOptions = { projects: ['Site', 'App'], statuses: ['To-do', 'Doing', 'Done'], labels: ['bug', 'ui'] };
const NEWEST = { by: 'updated', direction: 'desc' } as const;

const columnsOf = (chats: readonly Chat[], by: ChatFieldKind, order: readonly ChatSectionKey[] = []): BoardColumn[] => boardColumns(chats, by, OPTIONS, NEWEST, order);
const shape = (columns: readonly BoardColumn[]): Record<string, string[]> => Object.fromEntries(columns.map((column) => [column.label, column.chats.map((one) => one.id)]));
const labels = (columns: readonly BoardColumn[]): string[] => columns.map((column) => column.label);

function idOf(columns: readonly BoardColumn[], label: string): string {
  const found = columns.find((column) => column.label === label);
  if (found === undefined) throw new Error(`no column ${label}`);
  return found.id;
}

function moved(itemId: string, fromId: string, fromIds: string[], toId: string, toIds: string[], index: number): SortMove {
  return sortMove({ itemId, listId: fromId, index: fromIds.indexOf(itemId) }, { listId: toId, direction: 'vertical', rect: { x: 0, y: 0, width: 0, height: 0 }, ids: toIds, items: [] }, index);
}

function cardMove(columns: readonly BoardColumn[], card: string, from: string, to: string): SortMove {
  const ids = (label: string): string[] => columns.find((column) => column.label === label)?.chats.map((one) => one.id) ?? [];
  return moved(card, idOf(columns, from), ids(from), idOf(columns, to), ids(to), 0);
}

describe('the columns', () => {
  test('one per name of the organization, empty ones too, then a name only a chat has', () => {
    const chats = [chat('a', { status: 'doing' }), chat('b', { status: 'Later' })];
    expect(shape(columnsOf(chats, 'status'))).toEqual({ 'To-do': [], Doing: ['a'], Done: [], Later: ['b'], 'No status': [] });
  });

  test('the column of the chats without a name: never for labels, always for a status in use, else only when a chat needs it', () => {
    expect(labels(columnsOf([], 'status'))).toEqual(['To-do', 'Doing', 'Done']);
    expect(labels(columnsOf([chat('a', { project: 'Site' })], 'project'))).toEqual(['Site', 'App']);
    expect(shape(columnsOf([chat('a')], 'project'))).toEqual({ Site: [], App: [], 'No project': ['a'] });
    expect(shape(columnsOf([chat('a'), chat('b', { labels: ['ui', 'bug'] })], 'label'))).toEqual({ bug: ['b'], ui: ['b'] });
  });

  test('a saved order moves the columns, the one without a name too', () => {
    const chats = [chat('a'), chat('b', { status: 'Done' })];
    expect(labels(columnsOf(chats, 'status', [null, 'done']))).toEqual(['No status', 'Done', 'To-do', 'Doing']);
  });

  test('a dropped column gives the order to save', () => {
    const columns = columnsOf([chat('a')], 'project');
    const ids = columns.map((column) => column.id);
    const drop = (label: string, at: number): ChatSectionKey[] | null => droppedSectionOrder([], columns, moved(idOf(columns, label), 'board', ids, 'board', ids, at));
    expect(drop('App', 0)).toEqual(['app', 'site', null]);
  });

  test('pinned cards come first, then the sort', () => {
    const chats = [chat('old', {}, { updatedAt: 1 }), chat('new', {}, { updatedAt: 3 }), chat('pin', {}, { updatedAt: 2, pinned: true })];
    expect(boardSort(chats, NEWEST, OPTIONS).map((one) => one.id)).toEqual(['pin', 'new', 'old']);
  });

  test('a filter or a search takes cards away, never a column', () => {
    const chats = [chat('a', { status: 'Doing' }), chat('b', { status: 'Doing' })];
    expect(shape(keptCards(columnsOf(chats, 'status'), chats.slice(0, 1)))).toEqual({ 'To-do': [], Doing: ['a'], Done: [], 'No status': [] });
  });
});

describe('a dropped card', () => {
  test('takes the status, the project or the priority of its new column, and loses it in the column without a name', () => {
    const chats = [chat('a', { status: 'To-do', project: 'Site', priority: 'High' })];
    const change = (by: ChatFieldKind, from: string, to: string) => cardDrop(columnsOf([...chats, chat('b')], by), by, cardMove(columnsOf([...chats, chat('b')], by), 'a', from, to))?.change;
    expect(change('status', 'To-do', 'Done')).toEqual({ status: 'Done' });
    expect(change('project', 'Site', 'No project')).toEqual({ project: null });
    expect(change('priority', 'High', 'Low')).toEqual({ priority: 'Low' });
  });

  test('swaps one label and keeps the others, once each', () => {
    const drop = (own: string[]) => {
      const columns = columnsOf([chat('a', { labels: own })], 'label');
      return cardDrop(columns, 'label', cardMove(columns, 'a', 'bug', 'ui'))?.change;
    };
    expect(drop(['bug', 'later'])).toEqual({ labels: ['ui', 'later'] });
    expect(drop(['bug', 'ui'])).toEqual({ labels: ['ui'] });
  });

  test('changes nothing in its own column', () => {
    const columns = columnsOf([chat('a', { status: 'Done' })], 'status');
    const move = cardMove(columns, 'a', 'Done', 'Done');
    expect([acceptsCard(move), cardDrop(columns, 'status', move)]).toEqual([false, null]);
  });

  test('lands where the sort puts it', () => {
    const columns = columnsOf([chat('a', { status: 'To-do' }, { updatedAt: 5 }), chat('x', { status: 'Done' }, { updatedAt: 9 }), chat('y', { status: 'Done' }, { updatedAt: 1 })], 'status');
    expect(cardLanding(columns, cardMove(columns, 'a', 'To-do', 'Done'), (list) => boardSort(list, NEWEST, OPTIONS))).toBe(1);
  });
});

describe('the open chat', () => {
  test('is in the column it was opened from, else in the first that holds it', () => {
    const columns = columnsOf([chat('a', { labels: ['bug', 'ui'] })], 'label');
    expect([openColumnIndex(columns, 'a', idOf(columns, 'ui')), openColumnIndex(columns, 'a', null), openColumnIndex(columns, 'z', null)]).toEqual([1, 0, -1]);
  });

  test('its column scrolls into view, and never when it is already there', () => {
    const step = BOARD_COLUMN_WIDTH + BOARD_GAP;
    expect(revealScrollX(0, 0, 800, 18)).toBe(0);
    expect(revealScrollX(3, 0, 800, 18)).toBe(3 * step + BOARD_COLUMN_WIDTH + 36 - 800);
    expect(revealScrollX(0, 500, 800, 18)).toBe(0);
    expect(revealScrollX(2, 0, 300, 18)).toBe(2 * step);
  });
});

describe('the view', () => {
  const list: ChatListView = { ...NO_CHAT_LIST_VIEW, groupBy: 'label', filters: [{ field: 'label', value: 'bug' }], fields: ['status'] };

  test('the board keeps its own columns, sort, filters and fields, and the list gets its own back', () => {
    const board = withBoard(list, true);
    expect(shownView(board)).toMatchObject({ groupBy: 'status', sort: NEWEST, filters: undefined, fields: undefined });
    const changed = withShownView(board, { ...shownView(board), groupBy: 'project', fields: ['labels'] });
    expect(shownView(changed)).toMatchObject({ groupBy: 'project', fields: ['labels'] });
    const back = withBoard(changed, false);
    expect([isBoard(back), shownView(back)]).toEqual([false, back]);
    expect(back).toMatchObject({ groupBy: 'label', filters: list.filters, fields: ['status'] });
    expect(shownView(withBoard(back, true))).toMatchObject({ groupBy: 'project', fields: ['labels'] });
  });
});

test('a chat started from a column has the name of the column, next to the project', () => {
  expect(startTags(NO_CHAT_TAGS, 'Site', { kind: 'status', name: 'Done' })).toEqual({ project: 'Site', status: 'Done' });
  expect(startTags(NO_CHAT_TAGS, null, { kind: 'label', name: 'bug' })).toEqual({ labels: ['bug'] });
  expect(startTags(NO_CHAT_TAGS, 'Site', { kind: 'project', name: 'Site' })).toEqual({ project: 'Site' });
  expect(startTags(NO_CHAT_TAGS, null, null)).toBeNull();
});
