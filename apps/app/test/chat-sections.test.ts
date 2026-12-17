import { describe, expect, test } from 'bun:test';
import { parseCollapsed } from '../src/lib/chat-sections.ts';

describe('collapsed chat list sections', () => {
  test('only known sections are read back from what the browser kept', () => {
    expect([...parseCollapsed(null)]).toEqual([]);
    expect([...parseCollapsed('recent')]).toEqual(['recent']);
    expect([...parseCollapsed('recent,pinned')]).toEqual(['pinned', 'recent']);
    expect([...parseCollapsed('pinned,archived,')]).toEqual(['pinned']);
    expect([...parseCollapsed('usage,workers,bogus,members')]).toEqual(['members', 'workers', 'usage']);
    expect([...parseCollapsed('labels,project,statuses,projects')]).toEqual(['projects', 'statuses', 'labels']);
  });

  test('a folded group is kept by what it groups and its name, and nothing else is', () => {
    expect([...parseCollapsed('group:label:bug,recent,group:project:')]).toEqual(['recent', 'group:label:bug', 'group:project:']);
    expect([...parseCollapsed('group:agent:x,group:,group:status')]).toEqual([]);
    expect([...parseCollapsed(`group:label:${'x'.repeat(301)}`)]).toEqual([]);
    const many = Array.from({ length: 250 }, (_, at) => `group:label:${String(at)}`);
    const kept = [...parseCollapsed(many.join(','))];
    expect(kept).toHaveLength(200);
    expect(kept.at(-1)).toBe('group:label:249');
  });
});
