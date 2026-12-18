import { describe, expect, test } from 'bun:test';
import { timeOf, untilLabel } from '../src/lib/when-words.ts';

const NOW = Date.parse('2026-10-17T10:00:00Z');
const at = (ms: number): string => new Date(NOW + ms).toISOString();

describe('times in words', () => {
  test('a time ahead says how long until it', () => {
    expect(untilLabel(at(20_000), NOW)).toBe('in under a minute');
    expect(untilLabel(at(25 * 60_000), NOW)).toBe('in 25 min');
    expect(untilLabel(at(3 * 3_600_000), NOW)).toBe('in 3 h');
    expect(untilLabel(at(2 * 86_400_000), NOW)).toBe('in 2 d');
  });

  test('a time behind says how long ago, and a bad value stays as it is', () => {
    expect(untilLabel(at(-5 * 60_000), NOW)).toBe('5 min ago');
    expect(untilLabel('soon', NOW)).toBe('soon');
  });

  test('a time is ahead or behind in words', () => {
    expect(timeOf(at(3 * 3_600_000), NOW)).toBe('in 3 h');
    expect(timeOf(at(-2 * 3_600_000), NOW)).toBe('2 h ago');
  });
});
