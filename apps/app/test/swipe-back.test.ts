import { describe, expect, test } from 'bun:test';
import { swipeLeaves } from '../src/lib/swipe-back.js';

describe('the swipe back on a chat page', () => {
  test('leaves after a fifth of the width, or after a quick flick', () => {
    expect(swipeLeaves(81, 0, 400)).toBe(true);
    expect(swipeLeaves(80, 0, 400)).toBe(false);
    expect(swipeLeaves(30, 451, 400)).toBe(true);
    expect(swipeLeaves(30, 450, 400)).toBe(false);
  });

  test('never leaves for a move to the left or one too short to be meant', () => {
    expect(swipeLeaves(-200, -900, 400)).toBe(false);
    expect(swipeLeaves(10, 2000, 400)).toBe(false);
    expect(swipeLeaves(0, 0, 0)).toBe(false);
  });
});
