import { describe, expect, test } from 'bun:test';
import { sortMove, type SortMove } from '@stage-labs/kit/sortable';
import type { Chat } from '@metro-labs/client/api/chats';
import { chatListViewOf, NO_SECTION_ORDERS, SECTION_ORDER_MAX, type ChatSectionKey, type ChatTagOptions, type ChatTags } from '@metro-labs/core/chat-tags';
import { chatListSections } from '../src/lib/chat-groups.ts';
import { droppedSectionOrder, movedSectionOrder, orderedSections, sectionOrderWith } from '../src/lib/chat-section-order.ts';

const chat = (id: string, tags: Partial<ChatTags> = {}, pinned = false): Chat => ({ id, pinned, tags: { project: null, status: null, priority: null, labels: [], ...tags } }) as Chat;

const OPTIONS: ChatTagOptions = { projects: ['WESH', 'Snapshot', 'Metro'], statuses: [], labels: ['bug', 'ui'] };

const CHATS = [chat('a', { project: 'WESH', labels: ['ui'] }), chat('b', { project: 'Snapshot' }), chat('c'), chat('d', { project: 'Metro', labels: ['bug'] }), chat('p', { project: 'Metro' }, true)];

const labels = (order: readonly ChatSectionKey[], by: 'project' | 'label' = 'project', chats = CHATS): string[] => chatListSections(chats, by, OPTIONS, undefined, order).map((section) => section.label);

const keys = (keyed: readonly { key: ChatSectionKey }[]): ChatSectionKey[] => keyed.map((one) => one.key);

const SHOWN = [
  { id: 'group:project:wesh', key: 'wesh' },
  { id: 'group:project:snapshot', key: 'snapshot' },
  { id: 'group:project:metro', key: 'metro' },
  { id: 'group:project:', key: null },
];

function move(itemId: string, toIndex: number, sections = SHOWN): SortMove {
  const ids = sections.map((section) => section.id);
  return sortMove({ itemId, listId: 'chat-sections', index: ids.indexOf(itemId) }, { listId: 'chat-sections', direction: 'vertical', rect: { x: 0, y: 0, width: 0, height: 0 }, ids, items: [] }, toIndex);
}

function drop(saved: readonly ChatSectionKey[], key: ChatSectionKey, toIndex: number): ChatSectionKey[] | null {
  const shown = orderedSections(SHOWN, (section) => section.key, saved);
  return droppedSectionOrder(saved, shown, move(`group:project:${key ?? ''}`, toIndex, shown));
}

describe('the order of the sections of the chat list', () => {
  test('with no saved order the sections keep the order of the organization, No project last, and Pinned first', () => {
    expect(labels([])).toEqual(['Pinned', 'WESH', 'Snapshot', 'Metro', 'No project']);
  });

  test('a saved order wins, and a section never ordered goes after the ordered ones, in the order of the organization', () => {
    expect(labels([null, 'metro', 'wesh', 'snapshot'])).toEqual(['Pinned', 'No project', 'Metro', 'WESH', 'Snapshot']);
    expect(labels(['metro'])).toEqual(['Pinned', 'Metro', 'WESH', 'Snapshot', 'No project']);
    expect(labels(['snapshot', null])).toEqual(['Pinned', 'Snapshot', 'No project', 'WESH', 'Metro']);
    expect(sectionOrderWith(['snapshot', 'gone'], ['wesh', 'snapshot', null])).toEqual(['snapshot', 'gone', 'wesh', null]);
  });

  test('a section that is not shown keeps its saved place for when it comes back', () => {
    const order = ['metro', 'old', null, 'wesh', 'snapshot'];
    expect(labels(order)).toEqual(['Pinned', 'Metro', 'No project', 'WESH', 'Snapshot']);
    expect(movedSectionOrder(order, ['metro', null, 'wesh', 'snapshot'], 'snapshot', 'metro')).toEqual(['snapshot', 'metro', 'old', null, 'wesh']);
    expect(labels(order, 'project', [...CHATS, chat('e', { project: 'Old' })])).toEqual(['Pinned', 'Metro', 'Old', 'No project', 'WESH', 'Snapshot']);
  });

  test('each grouping has its own order: the project order does not move the labels', () => {
    expect(labels(['metro', 'wesh'], 'label')).toEqual(['Pinned', 'bug', 'ui', 'No label']);
    expect(labels([null, 'ui'], 'label')).toEqual(['Pinned', 'No label', 'ui', 'bug']);
  });

  test('a drop moves a section above or below another, from the move the list reports', () => {
    expect(drop([], 'wesh', 2)).toEqual(['snapshot', 'metro', 'wesh', null]);
    expect(drop([], 'wesh', 3)).toEqual(['snapshot', 'metro', null, 'wesh']);
    expect(drop([], null, 0)).toEqual([null, 'wesh', 'snapshot', 'metro']);
    expect(drop(['metro'], 'metro', 1)).toEqual(['wesh', 'metro', 'snapshot', null]);
    expect(drop(['metro', null], 'snapshot', 0)).toEqual(['snapshot', 'metro', null, 'wesh']);
    expect(drop(['metro', 'gone', null], 'metro', 1)).toEqual(['gone', null, 'metro', 'wesh', 'snapshot']);
    expect(drop(['metro', 'gone', null], 'wesh', 0)).toEqual(['wesh', 'metro', 'gone', null, 'snapshot']);
  });

  test('a drop that changes nothing, or names a section that is not shown, saves nothing', () => {
    const saved = ['wesh', 'snapshot', 'metro', null];
    expect(droppedSectionOrder(saved, SHOWN, { ...move('group:project:wesh', 1), toIndex: 0, fromIndex: 0, afterId: 'group:project:wesh' })).toBeNull();
    expect(droppedSectionOrder(saved, SHOWN, { ...move('group:project:wesh', 1), itemId: 'group:project:gone' })).toBeNull();
    expect(droppedSectionOrder(saved, SHOWN, { ...move('group:project:wesh', 1), beforeId: 'pinned' })).toBeNull();
    expect(movedSectionOrder(saved, ['wesh', null], 'wesh', 'metro')).toEqual(saved);
    expect(movedSectionOrder(saved, ['wesh', null], 'wesh', 'wesh')).toEqual(saved);
  });

  test('the order never grows past what metro.box keeps, and the sections not shown go first', () => {
    const old = Array.from({ length: SECTION_ORDER_MAX - 1 }, (_, at) => `old ${String(at)}`);
    const next = movedSectionOrder([...old, null], ['new', 'wesh', null], 'wesh', 'new');
    expect(next).toHaveLength(SECTION_ORDER_MAX);
    expect(next.slice(-4)).toEqual(['old 197', null, 'wesh', 'new']);
    expect(next).toContain('new');
    expect(next).not.toContain('old 198');
    const shown = Array.from({ length: SECTION_ORDER_MAX + 5 }, (_, at) => `name ${String(at)}`);
    expect(movedSectionOrder([], shown, 'name 1', 'name 0')).toHaveLength(SECTION_ORDER_MAX);
  });

  test('nothing given is changed in place', () => {
    const saved = Object.freeze(['metro', null]);
    const shown = Object.freeze(SHOWN.map((section) => Object.freeze({ ...section })));
    expect(droppedSectionOrder(saved, shown, move('group:project:wesh', 0, orderedSections(shown, (section) => section.key, saved)))).toEqual(['wesh', 'metro', null, 'snapshot']);
    expect(orderedSections(shown, (section) => section.key, saved)).toHaveLength(4);
    expect(saved).toEqual(['metro', null]);
    expect(keys(shown)).toEqual(['wesh', 'snapshot', 'metro', null]);
  });
});

describe('the saved order read from metro.box', () => {
  test('an answer without it, from an older api, is no saved order', () => {
    expect(chatListViewOf({ groupBy: 'project' }).sections).toEqual(NO_SECTION_ORDERS);
    expect(chatListViewOf({ groupBy: 'project', sections: 'wesh' }).sections).toEqual(NO_SECTION_ORDERS);
  });

  test('each grouping reads on its own, and one that cannot be read is no order', () => {
    const sections = { project: ['wesh', null], label: ['bug', 'bug'], status: [7], priority: ['urgent'], other: ['x'] };
    expect(chatListViewOf({ groupBy: 'project', sections }).sections).toEqual({ project: ['wesh', null], label: [], status: [], priority: ['urgent'] });
  });
});
