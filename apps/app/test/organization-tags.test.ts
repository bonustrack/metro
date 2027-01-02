import { expect, test } from 'bun:test';
import { chatCountWords, creatorLine, deleteTagLines, filterProjects, foldedTags, PROJECT_GROUP, TAG_GROUPS } from '../src/lib/organization-tags.ts';
import { startProject } from '../src/lib/new-chat-project.ts';

const rows = (count: number) => Array.from({ length: count }, (_, at) => ({ name: `tag ${String(at)}`, chats: at }));

test('a count reads in words', () => {
  expect([0, 1, 12].map(chatCountWords)).toEqual(['No chats', '1 chat', '12 chats']);
});

test('a long list folds, and never to hide a single row', () => {
  expect([foldedTags(rows(9), false).length, foldedTags(rows(10), false).length, foldedTags(rows(10), true).length]).toEqual([9, 8, 10]);
});

test('the delete dialog says what the chats lose', () => {
  const project = PROJECT_GROUP;
  const label = TAG_GROUPS.find((group) => group.kind === 'label');
  if (label === undefined) throw new Error('missing groups');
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

test('projects filter by who created them, and an unknown creator is never me', () => {
  const projects = [{ name: 'Mine', chats: 1, createdBy: 'me' }, { name: 'Theirs', chats: 0, createdBy: 'ann' }, { name: 'Old', chats: 0, createdBy: null }];
  const names = (filter: 'all' | 'mine' | 'others') => filterProjects(projects, filter, 'me').map((row) => row.name);
  expect([names('all'), names('mine'), names('others')]).toEqual([['Mine', 'Theirs', 'Old'], ['Mine'], ['Theirs', 'Old']]);
});

test('a project says who created it when that is known', () => {
  const members = [{ userId: 'ann', name: 'Ann', email: 'ann@example.com' }, { userId: 'bob', name: null, email: 'bob@example.com' }];
  expect(['me', 'ann', 'bob', 'gone', null].map((by) => creatorLine(by, 'me', members))).toEqual(['Created by you', 'Created by Ann', 'Created by bob@example.com', undefined, undefined]);
});
