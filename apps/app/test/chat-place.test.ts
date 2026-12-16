import { describe, expect, test } from 'bun:test';
import { FeedPlacer, type FeedList } from '../src/lib/chat-feed-placer.ts';
import { firstFor } from '../src/lib/chat-feed-window.ts';
import { lineIn, nearPlace, rowAtLine, type RowPlace } from '../src/lib/chat-place.ts';

const keyed = (count: number): { key: string }[] => Array.from({ length: count }, (_, at) => ({ key: `m${String(at)}` }));

describe('where a chat is read', () => {
  test('is the first message row still showing under the line, with how far into it the line is', () => {
    const boxes = [{ key: 'day:m1', top: 0, height: 20 }, { key: 'm1', top: 52, height: 100 }, { key: 'm2', top: 184, height: 400 }];
    const marked = (key: string): boolean => key.startsWith('m');
    expect(rowAtLine(boxes, 0, marked)).toEqual({ key: 'm1', part: 0 });
    expect(rowAtLine(boxes, 77, marked)).toEqual({ key: 'm1', part: 250 });
    expect(rowAtLine(boxes, 160, marked)).toEqual({ key: 'm2', part: 0 });
    expect(rowAtLine(boxes, 384, marked)).toEqual({ key: 'm2', part: 500 });
    expect(rowAtLine(boxes, 600, marked)).toBeNull();
    expect(lineIn({ top: 184, height: 400 }, 500)).toBe(384);
  });

  test('counts as the same place within a small part of one message, never across messages or with the end', () => {
    expect(nearPlace(null, null)).toBe(true);
    expect(nearPlace({ message: 'a', part: 100 }, { message: 'a', part: 120 })).toBe(true);
    expect(nearPlace({ message: 'a', part: 100 }, { message: 'a', part: 121 })).toBe(false);
    expect(nearPlace({ message: 'a', part: 0 }, { message: 'b', part: 0 })).toBe(false);
    expect(nearPlace({ message: 'a', part: 0 }, null)).toBe(false);
  });

  test('the web feed shows earlier rows when the place asked for is above what it shows', () => {
    const rows = keyed(100);
    expect(firstFor(rows, 'm70', null)).toBe('m70');
    expect(firstFor(rows, 'm70', 'm80')).toBe('m70');
    expect(firstFor(rows, 'm70', 'm40')).toBe('m30');
    expect(firstFor(rows, 'm70', 'm4')).toBe('m0');
    expect(firstFor(rows, 'm70', 'gone')).toBe('m70');
  });
});

describe('the phone feed', () => {
  function feed(): { placer: FeedPlacer; calls: string[]; noted: (RowPlace | null)[]; clock: { now: number } } {
    const calls: string[] = [];
    const noted: (RowPlace | null)[] = [];
    const clock = { now: 0 };
    const list: FeedList = {
      scrollToOffset: ({ offset }) => { calls.push(`offset ${String(offset)}`); },
      scrollToIndex: ({ index, viewPosition }) => { calls.push(`index ${String(index)} at ${String(viewPosition)}`); },
    };
    const placer = new FeedPlacer(() => clock.now);
    placer.list = list;
    placer.keys = ['m3', 'day:m2', 'm2', 'm1'];
    placer.place = { reach: { row: null, turn: 0 }, marks: new Map([['m1', 'id1'], ['m2', 'id2'], ['m3', 'id3']]), note: (row) => { noted.push(row); } };
    placer.sized(600);
    return { placer, calls, noted, clock };
  }

  test('goes to a row it has measured so the asked part sits at the top edge, and to its index while it has not', () => {
    const { placer, calls } = feed();
    placer.reach({ key: 'm1', part: 250 });
    expect(calls).toEqual(['index 3 at 1']);
    placer.frame('m1', { y: 2000, height: 400 });
    placer.reach({ key: 'm1', part: 250 });
    expect(calls.at(-1)).toBe('offset 1700');
    placer.reach({ key: 'gone', part: 0 });
    expect(calls).toHaveLength(2);
    placer.missed({ index: 3, averageItemLength: 150 });
    expect(calls.at(-1)).toBe('offset 450');
    placer.stop();
  });

  test('reports the end near the newest message, else the first message under the top edge, and nothing while it is going somewhere', () => {
    const { placer, noted } = feed();
    placer.frame('m3', { y: 48, height: 300 });
    placer.frame('day:m2', { y: 380, height: 20 });
    placer.frame('m2', { y: 432, height: 800 });
    placer.frame('m1', { y: 1264, height: 400 });
    placer.rested(150);
    expect(noted).toEqual([null]);
    placer.rested(432);
    expect(noted.at(-1)).toEqual({ key: 'm2', part: 250 });
    placer.rested(1200);
    expect(noted.at(-1)).toEqual({ key: 'm1', part: 0 });
    placer.reach({ key: 'm1', part: 0 });
    placer.rested(300);
    expect(noted).toHaveLength(3);
    placer.stop();
    placer.rested(300);
    expect(noted.at(-1)).toEqual({ key: 'm2', part: 415 });
  });
});
