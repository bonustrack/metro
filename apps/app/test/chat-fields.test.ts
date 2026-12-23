import { describe, expect, test } from 'bun:test';
import { toChat, type Chat } from '@metro-labs/client/api/chats';
import type { Organization } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { chatLastMessageOf, previewTextOf } from '@metro-labs/core/chat-preview';
import { CHAT_LIST_FIELDS, chatFieldsOf, chatListViewOf, type ChatListField } from '@metro-labs/core/chat-tags';
import { CHAT_FIELD_LABELS, chatRowPreview, hasChatField, toggleChatField, visibleChatRowFields } from '../src/lib/chat-fields.ts';

const SERVERS = [
  { id: 'agent1', name: 'Emma', host: 'emma.metro.box', avatar: 'https://example.com/emma.png', kind: 'box', createdAt: 0 },
] as unknown as Server[];

const ORG = {
  id: 'org1',
  name: 'Stage',
  members: [
    { userId: 'me', name: 'Fabien', email: 'fabien@stage.box', picture: 'https://example.com/fabien.png', role: 'admin' },
    { userId: 'bob', name: 'Bob', email: 'bob@stage.box', picture: null, role: 'member' },
  ],
} as unknown as Organization;

const CHAT: Chat = toChat({
  id: 'chat1',
  agent: 'agent1',
  title: 'Customize fields',
  createdBy: 'me',
  members: ['bob', 'me'],
  guests: [{ id: 'guest1', email: 'guest@example.org', access: 'read' }],
  tags: {
    project: 'Metro',
    status: '🚧 In progress',
    priority: 'High',
    labels: ['design', 'important', 'planning', 'urgent'],
  },
  lastMessage: { role: 'assistant', author: null, text: 'Fields are ready to test.' },
});

describe('chat list fields', () => {
  test('lists fields in Stage display order and toggles cleanly in canonical order', () => {
    expect(CHAT_LIST_FIELDS.map((id) => [id, CHAT_FIELD_LABELS[id]])).toEqual([
      ['members', 'Members'],
      ['project', 'Project'],
      ['status', 'Status'],
      ['labels', 'Labels'],
      ['priority', 'Priority'],
      ['avatar', 'Avatar'],
      ['lastMessage', 'Last message'],
    ]);
    let fields: ChatListField[] = [];
    fields = toggleChatField(fields, 'lastMessage');
    fields = toggleChatField(fields, 'members');
    fields = toggleChatField(fields, 'labels');
    expect(fields).toEqual(['members', 'labels', 'lastMessage']);
    expect(hasChatField(fields, 'labels')).toBe(true);
    expect(hasChatField(fields, 'avatar')).toBe(false);
    expect(toggleChatField(fields, 'labels')).toEqual(['members', 'lastMessage']);
  });

  test('validates saved fields and ignores malformed values', () => {
    expect(chatFieldsOf(['members', 'labels'])).toEqual(['members', 'labels']);
    expect(chatFieldsOf([])).toEqual([]);
    for (const bad of [null, 'labels', ['labels', 'labels'], ['assignees'], [1]]) {
      expect(chatFieldsOf(bad)).toBeNull();
      expect(chatListViewOf({ groupBy: null, fields: bad }).fields).toBeUndefined();
    }
    expect(chatListViewOf({ groupBy: null, fields: ['avatar', 'lastMessage'] }).fields).toEqual(['avatar', 'lastMessage']);
  });

  test('shows selected row metadata fields in order, deduplicates members, and caps labels at two plus overflow', () => {
    expect(visibleChatRowFields(CHAT, undefined, ORG, SERVERS)).toEqual([]);
    expect(visibleChatRowFields(CHAT, ['avatar', 'lastMessage'], ORG, SERVERS)).toEqual([]);
    const visible = visibleChatRowFields(CHAT, CHAT_LIST_FIELDS, ORG, SERVERS);
    expect(visible.map((field) => field.id)).toEqual(['members', 'project', 'status', 'labels', 'priority']);
    expect(visible[0]).toEqual({
      id: 'members',
      label: 'Members',
      people: [
        { key: 'agent:agent1', seed: 'emma.metro.box', name: 'Emma', avatar: 'https://example.com/emma.png' },
        { key: 'user:me', seed: 'me', name: 'Fabien', avatar: 'https://example.com/fabien.png' },
        { key: 'user:bob', seed: 'bob', name: 'Bob', avatar: null },
        { key: 'user:guest1', seed: 'guest1', name: 'guest@example.org', avatar: null },
      ],
    });
    expect(visible[1]).toEqual({ id: 'project', label: 'Project', value: 'Metro' });
    expect(visible[2]).toEqual({ id: 'status', label: 'Status', value: '🚧 In progress' });
    expect(visible[3]).toEqual({ id: 'labels', label: 'Labels', labels: ['design', 'important', '+2'] });
    expect(visible[4]).toEqual({ id: 'priority', label: 'Priority', value: 'High' });
  });

  test('omits empty metadata fields so blank chats keep a compact row', () => {
    const empty = toChat({ id: 'empty', agent: '', createdBy: '' });
    expect(visibleChatRowFields(empty, CHAT_LIST_FIELDS, ORG, SERVERS)).toEqual([]);
  });

  test('formats last message preview for drafts, self, agent, and other members', () => {
    expect(chatRowPreview(CHAT, '  Working on it  ', 'me', ORG, SERVERS)).toEqual({ prefix: 'Draft:', text: 'Working on it' });
    expect(chatRowPreview(CHAT, '', 'me', ORG, SERVERS)).toEqual({ text: 'Emma: Fields are ready to test.' });
    expect(chatRowPreview({ ...CHAT, lastMessage: { role: 'user', author: 'me', text: 'Ship it' } }, '', 'me', ORG, SERVERS)).toEqual({ text: 'You: Ship it' });
    expect(chatRowPreview({ ...CHAT, lastMessage: { role: 'user', author: 'bob', text: 'Looks good' } }, '', 'me', ORG, SERVERS)).toEqual({ text: 'Bob: Looks good' });
    expect(chatRowPreview({ ...CHAT, lastMessage: { role: 'aside', author: 'guest1', text: 'Quick note' } }, '', 'me', ORG, SERVERS)).toEqual({ text: 'guest@example.org: Quick note' });
    expect(chatRowPreview({ ...CHAT, lastMessage: null }, '', 'me', ORG, SERVERS)).toEqual({ text: '' });
  });

  test('extracts preview text from user, assistant, file, and error bodies', () => {
    expect(previewTextOf('user', { text: '  Hello\n  world  ' })).toBe('Hello world');
    expect(previewTextOf('user', { text: '', files: [{ id: 'file0000001', name: 'shot.png', type: 'image/png', size: 42 }] })).toBe('shot.png');
    expect(previewTextOf('user', { text: '', files: [{ id: 'file0000001', name: 'a.png', type: 'image/png', size: 1 }, { id: 'file0000002', name: 'b.png', type: 'image/png', size: 2 }] })).toBe('2 files');
    expect(previewTextOf('assistant', { state: 'done', error: null, parts: [{ type: 'text', text: 'First' }, { type: 'text', text: 'Internal note', note: true }, { type: 'text', text: 'Final   answer' }] })).toBe('Final answer');
    expect(previewTextOf('assistant', { state: 'error', error: 'Timed out', parts: [] })).toBe('Timed out');
    expect(chatLastMessageOf({ role: 'assistant', author: null, text: '  Hi  ' })).toEqual({ role: 'assistant', author: null, text: 'Hi' });
    expect(chatLastMessageOf({ role: 'event', author: null, text: 'Ignored' })).toBeNull();
  });
});
