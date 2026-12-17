import { describe, expect, test } from 'bun:test';
import type { Chat } from '@metro-labs/client/api/chats';
import { NO_TAG_OPTIONS, type ChatTagOptions, type ChatTags } from '@metro-labs/core/chat-tags';
import { chatListSections } from '../src/lib/chat-groups.ts';
import { parseCollapsed } from '../src/lib/chat-sections.ts';

const chat = (id: string, tags: Partial<ChatTags> = {}, pinned = false): Chat => ({ id, pinned, tags: { project: null, status: null, priority: null, labels: [], ...tags } }) as Chat;

const OPTIONS: ChatTagOptions = { projects: ['Metro', 'Stage'], statuses: ['To-do', 'Done'], labels: ['bug', 'ui'] };

const shape = (chats: Chat[], by: Parameters<typeof chatListSections>[1], options = OPTIONS): [string, string, string[]][] =>
  chatListSections(chats, by, options).map((section) => [section.id, section.label, section.chats.map((one) => one.id)]);

describe('the sections of the chat list', () => {
  test('with no grouping there is Pinned and Recent, and an empty one is left out', () => {
    expect(shape([chat('a'), chat('b', {}, true)], null)).toEqual([['pinned', 'Pinned', ['b']], ['recent', 'Recent', ['a']]]);
    expect(shape([chat('a')], null)).toEqual([['recent', 'Recent', ['a']]]);
    expect(shape([], 'label')).toEqual([]);
  });

  test('groups follow the order of the organization, with the chats that have none last', () => {
    const chats = [chat('a', { status: 'Done' }), chat('b'), chat('c', { status: 'To-do' }), chat('d', { status: 'done' })];
    expect(shape(chats, 'status')).toEqual([
      ['group:status:to-do', 'To-do', ['c']],
      ['group:status:done', 'Done', ['a', 'd']],
      ['group:status:', 'No status', ['b']],
    ]);
  });

  test('priority groups go from Urgent to Low whatever the organization lists, with no priority last', () => {
    const chats = [chat('a', { priority: 'Low' }), chat('b'), chat('c', { priority: 'Urgent' }), chat('d', { priority: 'Low' }), chat('e', { priority: 'High' })];
    expect(shape(chats, 'priority')).toEqual([
      ['group:priority:urgent', 'Urgent', ['c']],
      ['group:priority:high', 'High', ['e']],
      ['group:priority:low', 'Low', ['a', 'd']],
      ['group:priority:', 'No priority', ['b']],
    ]);
    expect([...parseCollapsed('priority,group:priority:urgent,group:other:x')]).toEqual(['priority', 'group:priority:urgent']);
  });

  test('a pinned chat stays in Pinned, and a chat with two labels is in both groups', () => {
    const chats = [chat('a', { labels: ['ui', 'bug'] }), chat('b', { labels: ['bug'] }, true), chat('c', { labels: ['ui'] })];
    expect(shape(chats, 'label')).toEqual([
      ['pinned', 'Pinned', ['b']],
      ['group:label:bug', 'bug', ['a']],
      ['group:label:ui', 'ui', ['a', 'c']],
    ]);
  });

  test('a name the organization list does not hold comes after the listed ones, by name', () => {
    const chats = [chat('a', { project: 'Zeta' }), chat('b', { project: 'Stage' }), chat('c', { project: 'Alpha' })];
    expect(shape(chats, 'project').map((row) => row[1])).toEqual(['Stage', 'Alpha', 'Zeta']);
    expect(shape(chats, 'project', NO_TAG_OPTIONS).map((row) => row[1])).toEqual(['Alpha', 'Stage', 'Zeta']);
  });

  test('a group key survives the fold store, whatever the name holds', () => {
    const [section] = chatListSections([chat('a', { project: 'A, B: c' })], 'project', NO_TAG_OPTIONS);
    expect(section?.id).toBe('group:project:a%2C%20b%3A%20c');
    expect([...parseCollapsed(`recent,${String(section?.id)}`)]).toEqual(['recent', 'group:project:a%2C%20b%3A%20c']);
  });
});
