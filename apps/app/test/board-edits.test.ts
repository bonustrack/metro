import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Chat } from '@metro-labs/client/api/chats';
import { NO_CHAT_LIST_VIEW, NO_CHAT_TAGS, type ChatListView, type ChatTagOptions, type ChatTags } from '@metro-labs/core/chat-tags';
import { chatsAfter, deleteColumnLines, editableKind, optionsAfter, titleEdit, titleNote } from '../src/lib/board-edits.ts';
import { boardColumns } from '../src/lib/chat-board.ts';
import { editTag } from '../src/lib/chat-queries.ts';
import { followedPreset, setNewChatPreset, useChosenPreset } from '../src/lib/new-chat-preset.ts';
import { orgKey } from '../src/lib/queries.ts';

const chat = (id: string, tags: Partial<ChatTags>): Chat => ({ id, pinned: false, tags: { ...NO_CHAT_TAGS, ...tags } }) as Chat;
const OPTIONS: ChatTagOptions = { projects: ['Site'], statuses: ['🎯 To-do', 'Done'], labels: ['bug', 'ui'] };
const COLUMNS = boardColumns([], 'status', OPTIONS, { by: 'updated', direction: 'desc' });

describe('the title of a column', () => {
  test('is saved clean, and nothing is saved when it did not change', () => {
    expect(titleEdit(COLUMNS, 'Done', '  Shipped   it ', 'blur')).toEqual({ kind: 'save', name: 'Shipped it' });
    expect(titleEdit(COLUMNS, 'Done', 'DONE', 'enter')).toEqual({ kind: 'save', name: 'DONE' });
    expect(titleEdit(COLUMNS, 'Done', 'Done', 'enter')).toEqual({ kind: 'close' });
  });

  test('refuses a name taken by another column, with or without its emoji, no name, and a long one', () => {
    expect(titleNote(COLUMNS, 'Done', 'to-do', false)).toBe('A column named 🎯 To-do already exists.');
    expect(titleNote(COLUMNS, null, '', false)).toBeNull();
    expect(titleNote(COLUMNS, null, '', true)).toBe('Enter a name.');
    expect(titleNote(COLUMNS, null, 'x'.repeat(25), false)).toBe('Use at most 24 characters.');
  });

  test('leaving the field drops a bad new name of a column, and keeps a draft that has text', () => {
    expect([titleEdit(COLUMNS, 'Done', 'to-do', 'blur').kind, titleEdit(COLUMNS, 'Done', 'to-do', 'enter').kind]).toEqual(['close', 'stay']);
    expect([titleEdit(COLUMNS, null, 'done', 'blur').kind, titleEdit(COLUMNS, null, ' ', 'blur').kind, titleEdit(COLUMNS, null, '', 'enter').kind]).toEqual(['stay', 'close', 'stay']);
  });
});

test('only the names an organization makes can be edited, and the delete dialog says where the chats go', () => {
  expect((['project', 'status', 'label', 'priority'] as const).map(editableKind)).toEqual(['project', 'status', 'label', null]);
  expect(deleteColumnLines('status', 'Done')).toEqual(['This deletes the status “Done” for the whole organization.', 'Its chats stay, and move to No status.']);
});

test('the names and the chats follow an edit', () => {
  expect(optionsAfter(OPTIONS, { kind: 'label', from: null, to: 'new' }).labels).toEqual(['bug', 'ui', 'new']);
  expect(optionsAfter(OPTIONS, { kind: 'status', from: 'done', to: 'Shipped' }).statuses).toEqual(['🎯 To-do', 'Shipped']);
  const chats = [chat('a', { status: 'Done', labels: ['bug', 'ui'] }), chat('b', { status: '🎯 To-do' })];
  expect(chatsAfter(chats, { kind: 'status', from: 'Done', to: null }).map((one) => one.tags.status)).toEqual([null, '🎯 To-do']);
  expect(chatsAfter(chats, { kind: 'label', from: 'bug', to: 'defect' })[0]?.tags.labels).toEqual(['defect', 'ui']);
});

test('a refused edit puts the chats, the names and the view back', async () => {
  const client = new QueryClient();
  const chats = [chat('a', { status: 'Done' })];
  const view: ChatListView = { ...NO_CHAT_LIST_VIEW, sections: { ...NO_CHAT_LIST_VIEW.sections, status: ['done', null] } };
  client.setQueryData(orgKey('chats'), chats);
  client.setQueryData(orgKey('chat-tags'), OPTIONS);
  client.setQueryData(orgKey('chat-view'), view);
  const during: unknown[] = [];
  const save = (): Promise<never> => {
    during.push(client.getQueryData<Chat[]>(orgKey('chats'))?.[0]?.tags.status, client.getQueryData<ChatListView>(orgKey('chat-view'))?.sections.status);
    return Promise.reject(new Error('no'));
  };
  expect(await editTag(client, { kind: 'status', from: 'Done', to: 'Shipped' }, save).catch((err: unknown) => String(err))).toBe('Error: no');
  expect(during).toEqual(['Shipped', ['shipped', null]]);
  expect([client.getQueryData<Chat[]>(orgKey('chats')), client.getQueryData<ChatTagOptions>(orgKey('chat-tags')), client.getQueryData<ChatListView>(orgKey('chat-view'))]).toEqual([chats, OPTIONS, view]);
});

test('the chip of the new chat page keeps its name when the edit is refused, and follows a saved one', async () => {
  const chip = (): string => renderToStaticMarkup(createElement(() => useChosenPreset()?.name ?? 'none'));
  const edit = { kind: 'status', from: 'Done', to: 'Shipped' } as const;
  setNewChatPreset({ kind: 'status', name: 'Done' });
  await editTag(new QueryClient(), edit, () => Promise.reject(new Error('no'))).catch(() => undefined);
  expect(chip()).toBe('Done');
  await editTag(new QueryClient(), edit, () => Promise.resolve({ projects: [], statuses: [], labels: [] }));
  expect(chip()).toBe('Shipped');
  setNewChatPreset(null);
});

test('the new chat page follows the column it was opened from', () => {
  const picked = { kind: 'status', name: 'Done' } as const;
  expect(followedPreset(picked, { kind: 'label', from: 'Done', to: null })).toBe(picked);
  expect(followedPreset(picked, { kind: 'status', from: null, to: 'New' })).toBe(picked);
  expect(followedPreset(picked, { kind: 'status', from: 'done', to: 'Shipped' })).toEqual({ kind: 'status', name: 'Shipped' });
  expect(followedPreset(picked, { kind: 'status', from: 'Done', to: null })).toBeNull();
  expect(followedPreset(null, { kind: 'status', from: 'Done', to: 'Shipped' })).toBeNull();
});
