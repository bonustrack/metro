import { describe, expect, test } from 'bun:test';
import type { ChatTags } from '@metro-labs/core/chat-tags';
import { parseSideView, sideViewWords, tagSectionsShown } from '../src/lib/chat-side-view.ts';

const NONE: ChatTags = { project: null, status: null, priority: null, labels: [] };

describe('the sections of the chat sidebar', () => {
  test('nothing kept shows every section and hides the empty ones', () => {
    const view = parseSideView(null);
    expect([...view.hidden]).toEqual([]);
    expect(view.empty).toBe(false);
    expect(sideViewWords(view)).toBeNull();
  });

  test('only known sections are read back, in the order of the sidebar', () => {
    const view = parseSideView('usage,bogus,members,empty,pinned,');
    expect([...view.hidden]).toEqual(['members', 'usage']);
    expect(view.empty).toBe(true);
    expect(sideViewWords(view)).toBe('members,usage,empty');
    expect(parseSideView(sideViewWords(view))).toEqual(view);
  });

  test('an empty section shows only when asked, and a hidden one never', () => {
    const tags: ChatTags = { project: null, status: 'Done', priority: null, labels: ['bug'] };
    expect(tagSectionsShown(parseSideView(null), NONE)).toEqual([]);
    expect(tagSectionsShown(parseSideView(null), tags)).toEqual(['status', 'label']);
    expect(tagSectionsShown(parseSideView('empty'), NONE)).toEqual(['project', 'status', 'priority', 'label']);
    expect(tagSectionsShown(parseSideView('statuses,empty'), tags)).toEqual(['project', 'priority', 'label']);
    expect(tagSectionsShown(parseSideView('labels'), tags)).toEqual(['status']);
  });

  test('before the chat is read, only the sections that show empty are known', () => {
    expect(tagSectionsShown(parseSideView(null), null)).toEqual([]);
    expect(tagSectionsShown(parseSideView('empty,projects'), null)).toEqual(['status', 'priority', 'label']);
  });
});
