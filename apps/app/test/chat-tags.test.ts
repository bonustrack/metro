import { describe, expect, test } from 'bun:test';
import { chatTagsEventOf, chatTagsOf, cleanChatTag } from '@metro-labs/core/chat-tags';
import { pickedOf, sameTags, tagChange, tagSearch, tagsClauses, toggledTag } from '../src/lib/chat-tags.ts';
import { eventWords } from '../src/lib/chat-words.ts';

describe('chat project, status and labels', () => {
  test('a chat from an older api has none, and a bad value is dropped', () => {
    expect(chatTagsOf(undefined)).toEqual({ project: null, status: null, labels: [] });
    expect(chatTagsOf({ project: ' Metro ', status: 7, labels: ['bug', 'Bug', 'ui'] })).toEqual({ project: 'Metro', status: null, labels: ['bug', 'ui'] });
    expect(chatTagsOf({ labels: ['ok', ''] }).labels).toEqual([]);
  });

  test('a name is one line of 24 characters at most', () => {
    expect(cleanChatTag('  in\n progress\t now ')).toBe('in progress now');
    expect(cleanChatTag('x'.repeat(40))).toHaveLength(24);
    expect(cleanChatTag(12)).toBe('');
  });

  test('what a section shows and what a pick sends', () => {
    const tags = { project: 'Metro', status: null, labels: ['bug', 'ui'] };
    expect(pickedOf(tags, 'project')).toEqual(['Metro']);
    expect(pickedOf(tags, 'status')).toEqual([]);
    expect(pickedOf(tags, 'label')).toEqual(['bug', 'ui']);
    expect(tagChange('project', ['Stage'])).toEqual({ project: 'Stage' });
    expect(tagChange('status', [])).toEqual({ status: null });
    expect(tagChange('label', ['bug'])).toEqual({ labels: ['bug'] });
  });

  test('a label is toggled whatever its case, and the same set is not a change', () => {
    expect(toggledTag(['bug', 'ui'], 'BUG')).toEqual(['ui']);
    expect(toggledTag(['bug'], 'ui')).toEqual(['bug', 'ui']);
    expect(sameTags(['bug', 'ui'], ['UI', 'bug'])).toBe(true);
    expect(sameTags(['bug'], ['bug', 'ui'])).toBe(false);
  });

  test('the picker searches, and offers to create only a name nobody has', () => {
    const options = ['Bug', 'Design', 'Urgent'];
    expect(tagSearch('', options, ['mine'])).toEqual({ shown: ['Bug', 'Design', 'Urgent', 'mine'], typed: '', exact: null, creatable: false });
    expect(tagSearch(' ur ', options, [])).toEqual({ shown: ['Urgent'], typed: 'ur', exact: null, creatable: true });
    expect(tagSearch('bug', options, [])).toEqual({ shown: ['Bug'], typed: 'bug', exact: 'Bug', creatable: false });
    expect(tagSearch('MINE', options, ['mine']).creatable).toBe(false);
    expect(tagSearch('zzz', options, [])).toEqual({ shown: [], typed: 'zzz', exact: null, creatable: true });
    expect(tagSearch('done', ['🎯 To-do', '✅ Done'], [])).toEqual({ shown: ['✅ Done'], typed: 'done', exact: '✅ Done', creatable: false });
  });

  test('a change reads as short clauses in the chat', () => {
    expect(tagsClauses({ kind: 'tags', project: { from: null, to: 'Metro' } })).toEqual(['set the project to “Metro”']);
    expect(tagsClauses({ kind: 'tags', status: { from: 'Doing', to: 'Done' } })).toEqual(['changed the status to “Done”']);
    expect(tagsClauses({ kind: 'tags', project: { from: 'Metro', to: null } })).toEqual(['removed the project “Metro”']);
    expect(tagsClauses({ kind: 'tags', labels: { added: ['bug'], removed: [] } })).toEqual(['added the label “bug”']);
    expect(tagsClauses({ kind: 'tags', labels: { added: ['bug', 'ui', 'p1'], removed: ['old'] } })).toEqual(['added the labels “bug”, “ui” and “p1”', 'removed the label “old”']);
    expect(tagsClauses({ kind: 'tags' })).toEqual([]);
  });

  test('the chat line joins every change of one save', () => {
    const event = chatTagsEventOf({ kind: 'tags', project: { from: null, to: 'Metro' }, status: { from: null, to: 'Done' } });
    expect(eventWords(event, [], 'user_me')).toBe('set the project to “Metro” • set the status to “Done”');
    expect(chatTagsEventOf({ kind: 'tags' })).toBeNull();
    expect(chatTagsEventOf({ kind: 'tags', status: { from: 'Done', to: 'done' } })).toBeNull();
  });
});
