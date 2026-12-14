import { describe, expect, test } from 'bun:test';
import { parseCollapsed } from '../src/lib/chat-sections.ts';

describe('collapsed chat list sections', () => {
  test('only known sections are read back from what the browser kept', () => {
    expect([...parseCollapsed(null)]).toEqual([]);
    expect([...parseCollapsed('recent')]).toEqual(['recent']);
    expect([...parseCollapsed('recent,pinned')]).toEqual(['pinned', 'recent']);
    expect([...parseCollapsed('pinned,archived,')]).toEqual(['pinned']);
    expect([...parseCollapsed('usage,workers,bogus,members')]).toEqual(['members', 'workers', 'usage']);
  });
});
