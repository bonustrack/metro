import { describe, expect, test } from 'bun:test';
import { edgeShift } from '../src/lib/rail-tip-store.js';

describe('a tooltip near the edge of the window', () => {
  test('stays where it is when it fits', () => {
    expect(edgeShift(500, 120, 1000)).toBe(0);
    expect(edgeShift(68, 120, 1000)).toBe(0);
    expect(edgeShift(932, 120, 1000)).toBe(0);
  });

  test('moves back inside, 8 px from the edge it would cross', () => {
    expect(edgeShift(973, 120, 1000)).toBe(-41);
    expect(edgeShift(20, 120, 1000)).toBe(48);
  });

  test('is centred in a window too small for it', () => {
    expect(edgeShift(280, 400, 300)).toBe(-130);
  });
});
