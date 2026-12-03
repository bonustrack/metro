import { describe, expect, test } from 'bun:test';
import { placement } from '../src/lib/menu-placement.ts';

const viewport = { width: 1000, height: 800 };

describe('where a dropdown menu opens', () => {
  test('a start-aligned button on the left opens its menu from its left edge', () => {
    expect(placement({ x: 100, y: 100, width: 120, height: 30 }, 'start', viewport).left).toBe(100);
  });

  test('a start-aligned button on the right opens its menu ending at its right edge, never beside it', () => {
    const at = placement({ x: 700, y: 700, width: 160, height: 30 }, 'start', viewport);
    expect(at.right).toBe(1000 - 860);
    expect(at.left).toBeUndefined();
  });

  test('an end-aligned button keeps its menu on its right edge', () => {
    expect(placement({ x: 700, y: 100, width: 160, height: 30 }, 'end', viewport).right).toBe(1000 - 860);
  });
});
