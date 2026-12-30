import { expect, test } from 'bun:test';
import { chatCountWords, deleteTagLines, foldedTags, TAG_GROUPS } from '../src/lib/organization-tags.ts';
import { startProject } from '../src/lib/new-chat-project.ts';

const rows = (count: number) => Array.from({ length: count }, (_, at) => ({ name: `tag ${String(at)}`, chats: at }));

test('a count reads in words', () => {
  expect([0, 1, 12].map(chatCountWords)).toEqual(['No chats', '1 chat', '12 chats']);
});

test('a long list folds, and never to hide a single row', () => {
  expect([foldedTags(rows(9), false).length, foldedTags(rows(10), false).length, foldedTags(rows(10), true).length]).toEqual([9, 8, 10]);
});

test('the delete dialog says what the chats lose', () => {
  const [project, , label] = TAG_GROUPS;
  if (project === undefined || label === undefined) throw new Error('missing groups');
  expect(deleteTagLines(project, { name: 'Website', chats: 0 })).toEqual(['No chat uses it.']);
  expect(deleteTagLines(project, { name: 'Website', chats: 2 })).toEqual(['2 chats will have no project.', 'The chats stay.']);
  expect(deleteTagLines(label, { name: 'bug', chats: 1 })).toEqual(['1 chat will have this label removed.', 'The chats stay.']);
});

test('a new chat starts in the last project only while it exists', () => {
  expect(startProject('Website', undefined)).toBe('Website');
  expect(startProject('website', ['Website'])).toBe('Website');
  expect(startProject('Website', ['Site'])).toBeNull();
  expect(startProject(null, ['Site'])).toBeNull();
});
