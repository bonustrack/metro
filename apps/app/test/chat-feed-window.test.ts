import { describe, expect, test } from 'bun:test';
import { earlierFirst, FIRST_ROWS, MORE_ROWS, newestFirst, shownFrom } from '../src/lib/chat-feed-window.ts';

const rows = (count: number, from = 0): { key: string }[] => Array.from({ length: count }, (_, index) => ({ key: `m${String(from + index)}` }));

describe('the rows of a chat the web draws', () => {
  test('a chat opens on its newest rows, and a short one shows them all', () => {
    const long = rows(100);
    expect(newestFirst(long)).toBe(`m${String(100 - FIRST_ROWS)}`);
    expect(shownFrom(long, newestFirst(long))).toBe(100 - FIRST_ROWS);
    const short = rows(5);
    expect(shownFrom(short, newestFirst(short))).toBe(0);
    expect(newestFirst([])).toBeNull();
    expect(shownFrom([], null)).toBe(0);
  });

  test('new rows at the end never take a shown row away, since the first shown row is held by its key', () => {
    const before = rows(100);
    const first = newestFirst(before);
    const after = [...before, ...rows(7, 100)];
    expect(shownFrom(after, first)).toBe(100 - FIRST_ROWS);
    expect(after.length - shownFrom(after, first)).toBe(FIRST_ROWS + 7);
  });

  test('scrolling up adds a batch of earlier rows until the first row of the chat, and stops there', () => {
    const all = rows(100);
    let first = newestFirst(all);
    const steps: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      first = earlierFirst(all, shownFrom(all, first));
      steps.push(shownFrom(all, first));
    }
    expect(steps).toEqual([70 - MORE_ROWS, 10, 0, 0, 0]);
  });

  test('a first row that is gone falls back to the newest rows instead of showing nothing', () => {
    expect(shownFrom(rows(100), 'gone')).toBe(100 - FIRST_ROWS);
  });
});
