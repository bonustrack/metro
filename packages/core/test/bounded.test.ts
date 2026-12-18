import { expect, test } from 'bun:test';
import { dropOldest, putNewest } from '../src/bounded.js';

test('the oldest entries leave once the cap is passed, for a map and for a set', () => {
  const set = new Set(['a', 'b', 'c', 'd']);
  dropOldest(set, 2);
  expect([...set]).toEqual(['c', 'd']);
  const map = new Map([['a', 1], ['b', 2]]);
  dropOldest(map, 2);
  expect([...map.keys()]).toEqual(['a', 'b']);
  dropOldest(map, 0);
  expect(map.size).toBe(0);
});

test('a key written again becomes the newest, so the other one is dropped first', () => {
  const map = new Map([['a', 1], ['b', 2]]);
  putNewest(map, 'a', 3, 2);
  expect([...map]).toEqual([['b', 2], ['a', 3]]);
  putNewest(map, 'c', 4, 2);
  expect([...map]).toEqual([['a', 3], ['c', 4]]);
});
