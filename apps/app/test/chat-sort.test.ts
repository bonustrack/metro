import { describe, expect, test } from 'bun:test';
import type { Chat } from '@metro-labs/client/api/chats';
import { chatListViewOf, chatSortOf, DEFAULT_CHAT_SORT, NO_SECTION_ORDERS, NO_TAG_OPTIONS, type ChatSort, type ChatTagOptions, type ChatTags } from '@metro-labs/core/chat-tags';
import { chatListSections } from '../src/lib/chat-groups.ts';
import { sortChats } from '../src/lib/chat-sort.ts';

const DAY = 86_400_000;
const AT = Date.parse('2026-12-18T08:00:00Z');
const OPTIONS: ChatTagOptions = { projects: [], statuses: ['To-do', 'In progress', 'Done'], labels: [] };

const chat = (id: string, created: number, updated: number, tags: Partial<ChatTags> = {}, pinned = false): Chat =>
  ({ id, pinned, createdAt: AT - created * DAY, updatedAt: AT - updated * DAY, tags: { project: null, status: null, priority: null, labels: [], ...tags } }) as Chat;

const CHATS = [
  chat('a', 9, 1, { status: 'Done', priority: 'Low' }),
  chat('b', 5, 2, { status: 'to-do' }),
  chat('c', 7, 3, { priority: 'Urgent' }),
  chat('d', 1, 4, { status: 'Blocked', priority: 'High' }),
];

const ids = (sort: ChatSort, chats = CHATS, options = OPTIONS): string => sortChats(chats, sort, options).map((one) => one.id).join('');

describe('the order of the chat list', () => {
  test('updated, newest first, is the order the list already had', () => {
    expect(ids(DEFAULT_CHAT_SORT)).toBe('abcd');
    expect(ids({ by: 'updated', direction: 'asc' })).toBe('dcba');
    expect(ids(DEFAULT_CHAT_SORT, [...CHATS].reverse())).toBe('abcd');
  });

  test('created sorts by when the chat was started', () => {
    expect(ids({ by: 'created', direction: 'desc' })).toBe('dbca');
    expect(ids({ by: 'created', direction: 'asc' })).toBe('acbd');
  });

  test('priority goes from Urgent down when descending, and a chat with none is last both ways', () => {
    expect(ids({ by: 'priority', direction: 'desc' })).toBe('cdab');
    expect(ids({ by: 'priority', direction: 'asc' })).toBe('adcb');
  });

  test('status follows the list of the organization, then other statuses by name, and none is last both ways', () => {
    expect(ids({ by: 'status', direction: 'asc' })).toBe('badc');
    expect(ids({ by: 'status', direction: 'desc' })).toBe('dabc');
    expect(ids({ by: 'status', direction: 'asc' }, CHATS, NO_TAG_OPTIONS)).toBe('dabc');
  });

  test('chats that tie keep the newest update first, and without a date the order they came in', () => {
    const same = [chat('x', 1, 5, { priority: 'High' }), chat('y', 1, 2, { priority: 'High' }), chat('z', 1, 9)];
    expect(ids({ by: 'priority', direction: 'asc' }, same)).toBe('yxz');
    const bare = ['m', 'n', 'o'].map((id) => ({ id, pinned: false, tags: { project: null, status: null, priority: null, labels: [] } }) as unknown as Chat);
    expect(ids({ by: 'created', direction: 'asc' }, bare)).toBe('mno');
  });

  test('pinned chats keep their own order, and each group is sorted', () => {
    const chats = [chat('p', 1, 9, { priority: 'Low' }, true), chat('q', 1, 1, { priority: 'Urgent' }, true), ...CHATS];
    const sections = chatListSections(chats, 'priority', OPTIONS, { by: 'created', direction: 'asc' });
    expect(sections.map((section) => [section.label, section.chats.map((one) => one.id).join('')])).toEqual([['Pinned', 'pq'], ['Urgent', 'c'], ['High', 'd'], ['Low', 'a'], ['No priority', 'b']]);
    expect(chatListSections(chats, null, OPTIONS, { by: 'priority', direction: 'desc' }).map((section) => section.chats.map((one) => one.id).join(''))).toEqual(['pq', 'cdab']);
  });
});

describe('a view read from metro.box', () => {
  test('an answer without a sort, or with one that is not known, reads as updated, newest first', () => {
    expect(chatListViewOf({ groupBy: 'status' })).toEqual({ groupBy: 'status', sort: DEFAULT_CHAT_SORT, agents: [], sections: NO_SECTION_ORDERS });
    expect(chatListViewOf({ groupBy: null, sort: { by: 'agent', direction: 'asc' } })).toEqual({ groupBy: null, sort: DEFAULT_CHAT_SORT, agents: [], sections: NO_SECTION_ORDERS });
    expect(chatListViewOf({ groupBy: 'label', sort: { by: 'priority', direction: 'asc' } })).toEqual({ groupBy: 'label', sort: { by: 'priority', direction: 'asc' }, agents: [], sections: NO_SECTION_ORDERS });
    expect(chatListViewOf({ groupBy: null, agents: ['emma0000001', 'tony0000001'] }).agents).toEqual(['emma0000001', 'tony0000001']);
    for (const agents of [['a', 'a'], ['not an id'], 'emma0000001', [7]]) expect(chatListViewOf({ groupBy: null, agents }).agents).toEqual([]);
    for (const bad of [null, 'status', {}, { by: 'status' }, { by: 'status', direction: 'up' }]) expect(chatSortOf(bad)).toBeNull();
  });
});
