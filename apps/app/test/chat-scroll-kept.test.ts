import { describe, expect, test } from 'bun:test';
import { chatView, keepScroll, keptScroll } from '../src/lib/chat-scroll-kept.ts';

describe('the scroll position kept for a chat', () => {
  test('a chat and each of its workers have a place of their own', () => {
    expect(chatView('c1')).toBe('c1');
    expect(chatView('c1', null)).toBe('c1');
    expect(chatView('c1', 'w1')).toBe('c1/w1');
    keepScroll(chatView('c1'), 1200);
    keepScroll(chatView('c1', 'w1'), 300);
    expect(keptScroll('c1')).toBe(1200);
    expect(keptScroll('c1/w1')).toBe(300);
    expect(keptScroll('c2')).toBeNull();
  });

  test('a view left at its end keeps nothing, so it opens at the end again', () => {
    keepScroll('end', 900);
    keepScroll('end', null);
    expect(keptScroll('end')).toBeNull();
  });

  test('only the last hundred views are kept', () => {
    keepScroll('first', 1);
    for (let i = 0; i < 100; i += 1) keepScroll(`v${String(i)}`, i);
    expect(keptScroll('first')).toBeNull();
    expect(keptScroll('v0')).toBe(0);
    expect(keptScroll('v99')).toBe(99);
  });
});
