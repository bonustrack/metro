import { describe, expect, test } from 'bun:test';
import type { ChatTags } from '@metro-labs/core/chat-tags';
import { configurePlatform, memoryKeyValue, readItem } from '@metro-labs/client/platform';
import { keepSideOpen, parseSideView, sideKeptOpen, sideSections, sideViewWords, tagSectionsShown, toggleSideEmpty, toggleSideSection } from '../src/lib/chat-side-view.ts';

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

  test('a chat with several agents has notes, and no machine of one agent', () => {
    expect(sideSections(false, true)).toContain('notes');
    expect(sideSections(false, true)).not.toContain('machine');
    expect(sideSections(false, false)).toContain('machine');
    expect(sideSections(false, false)).not.toContain('notes');
    expect(sideSections(true, false)).toEqual(['members', 'workers', 'usage', 'machine']);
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

  test('the closed sidebar and the hidden sections are kept apart, and neither overwrites the other', () => {
    configurePlatform({ kv: memoryKeyValue({ 'metro.chat.side': 'closed' }) });
    expect(parseSideView('closed')).toEqual(parseSideView(null));
    expect(sideKeptOpen()).toBe(true);
    toggleSideSection('usage');
    expect(readItem('metro.chat.side')).toBe('usage');
    expect(sideKeptOpen()).toBe(true);
    keepSideOpen(false);
    expect(readItem('metro.chat.side.closed')).toBe('closed');
    expect(readItem('metro.chat.side')).toBe('usage');
    expect(sideKeptOpen()).toBe(false);
    toggleSideEmpty();
    expect(readItem('metro.chat.side')).toBe('usage,empty');
    expect(sideKeptOpen()).toBe(false);
    toggleSideEmpty();
    toggleSideSection('usage');
    expect(readItem('metro.chat.side')).toBeNull();
    expect(sideKeptOpen()).toBe(false);
    keepSideOpen(true);
    expect(readItem('metro.chat.side.closed')).toBeNull();
    expect(sideKeptOpen()).toBe(true);
  });
});
