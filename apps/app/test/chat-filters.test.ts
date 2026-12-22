import { describe, expect, test } from 'bun:test';
import { toChat, type Chat } from '@metro-labs/client/api/chats';
import { CHAT_PRIORITIES, chatFiltersOf, chatListViewOf, NO_TAG_OPTIONS, type ChatFilter } from '@metro-labs/core/chat-tags';
import { filteredChats, filterOptions, toggleFilter } from '../src/lib/chat-filters.ts';
import { chatListSections, pinOrder } from '../src/lib/chat-groups.ts';

const NOW = Date.parse('2026-12-22T12:00Z');
const DAY = 86_400_000;
const CHATS = [
  toChat({ id: 'a', agent: 'A', createdBy: 'me', members: ['bob'], updatedAt: NOW - DAY, pinned: true, tags: { project: 'News', priority: 'High', labels: ['Bug', 'Web'] } }),
  toChat({ id: 'b', agent: 'B', createdBy: 'bob', updatedAt: NOW - 2 * DAY, tags: { project: 'News', priority: 'Low', status: 'Done', labels: ['bug'] } }),
  toChat({ id: 'c', agent: 'A', createdBy: 'me', guests: [{ id: 'guest', email: 'guest@example.org', access: 'read' }], createdAt: NOW - 5 * DAY, tags: { project: 'App', priority: 'Low' } }),
  toChat({ id: 'd', agent: 'B', createdBy: 'me' }),
];
const ids = (...filters: ChatFilter[]): string[] => filteredChats(CHATS, filters, NOW, new Set(['c'])).map((chat) => chat.id);

describe('chat filters', () => {
  test('any included value in each field, every field together, and an exclusion always wins', () => {
    const either: ChatFilter[] = [{ field: 'priority', value: 'High' }, { field: 'priority', value: 'Low' }];
    const bug: ChatFilter = { field: 'label', value: 'BUG' };
    const notWeb: ChatFilter = { field: 'label', value: 'web', exclude: true };
    expect(ids(...either)).toEqual(['a', 'b', 'c']);
    expect(ids(...either, bug)).toEqual(['a', 'b']);
    expect(ids(...either, bug, notWeb)).toEqual(['b']);
    expect(ids(notWeb)).toEqual(['b', 'c', 'd']);
    expect(ids({ field: 'status', value: 'done' }, { field: 'project', value: 'app' })).toEqual([]);
    expect(ids({ field: 'has', value: 'label' }, { field: 'has', value: 'draft' })).toEqual(['a', 'b', 'c']);
    expect(ids({ field: 'has', value: 'draft' })).toEqual(['c']);
  });

  test('last activity is inclusive, falls back to creation and keeps an unknown time', () => {
    const day = toggleFilter([], 'activity', '1d');
    expect(ids(...day)).toEqual(['a', 'd']);
    const week = toggleFilter(day, 'activity', '7d');
    expect(week).toEqual([{ field: 'activity', value: '7d' }]);
    expect(ids(...week)).toEqual(['a', 'b', 'c', 'd']);
    expect(toggleFilter(week, 'activity', 'all')).toEqual([]);
  });

  test('members match by stable id without waiting for agent or organization names', () => {
    expect(ids({ field: 'member', value: 'user:bob' })).toEqual(['a', 'b']);
    expect(ids({ field: 'member', value: 'user:guest' })).toEqual(['c']);
    expect(ids({ field: 'member', value: 'agent:A' })).toEqual(['a', 'c']);
    expect(ids({ field: 'member', value: 'agent:a' })).toEqual([]);
    const options = filterOptions('member', CHATS, NO_TAG_OPTIONS, ['user:gone'], 'me');
    expect(options[0]).toMatchObject({ label: '@me', value: 'user:me' });
    expect(options.map((one) => one.value)).toContain('user:gone');
  });

  test('stale picks stay removable and switching sides replaces rather than contradicts a pick', () => {
    const picked = toggleFilter([], 'label', 'Old');
    expect(ids(...picked)).toEqual([]);
    expect(filterOptions('label', CHATS, NO_TAG_OPTIONS, ['Old'], null).map((one) => one.value)).toEqual(['Bug', 'Web', 'Old']);
    expect(filterOptions('priority', [], NO_TAG_OPTIONS, [], null).map((one) => one.value)).toEqual([...CHAT_PRIORITIES]);
    const excluded = toggleFilter(picked, 'label', 'old', true);
    expect(excluded).toEqual([{ field: 'label', value: 'old', exclude: true }]);
    expect(toggleFilter(excluded, 'label', 'OLD', true)).toEqual([]);
  });

  test('filter before grouping and sorting, and keep hidden pins in their slots on a drop', () => {
    const pin = (id: string, project: string): Chat => toChat({ id, pinned: true, tags: { project } });
    const chats = [...CHATS, pin('e', 'App'), pin('f', 'News'), toChat({ id: 'g', createdAt: NOW, tags: { project: 'News', priority: 'High' } })];
    const shown = filteredChats(chats, [{ field: 'project', value: 'news' }], NOW, new Set());
    const sections = chatListSections(shown, 'project', NO_TAG_OPTIONS, { by: 'priority', direction: 'desc' });
    expect(sections.map((section) => [section.label, section.chats.map((chat) => chat.id)])).toEqual([['Pinned', ['a', 'f']], ['News', ['g', 'b']]]);
    expect(pinOrder(chats, ['f', 'a'])).toEqual(['f', 'e', 'a']);
    expect(pinOrder(chats, ['f', 'gone', 'a'])).toEqual(['f', 'e', 'a']);
  });

  test('read old or malformed views without applying a partial filter', () => {
    const label = { field: 'label', value: 'Bug' };
    for (const bad of [[label, { field: 'label', value: 'bug', exclude: true }], [{ field: 'activity', value: '8d' }], [{ field: 'member', value: 'x' }], [{ field: 'has', value: 'draft', exclude: true }]]) {
      expect(chatFiltersOf(bad)).toBeNull();
      expect(chatListViewOf({ groupBy: 'project', filters: bad }).filters).toBeUndefined();
    }
    expect(chatListViewOf({ groupBy: null }).filters).toBeUndefined();
    expect(chatListViewOf({ groupBy: null, filters: [label] }).filters).toEqual([label]);
  });
});
