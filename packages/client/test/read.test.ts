import { describe, expect, test } from 'bun:test';
import { filled, finiteOrNull, isRecord, kept, nonNegative, positive, recordOf, records, str, strings, unexpected, wholeCount } from '../src/read.js';

describe('reading an answer', () => {
  test('isRecord takes a plain object only', () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('x')).toBe(false);
  });

  test('recordOf falls back to an empty object', () => {
    expect(recordOf({ a: 1 })).toEqual({ a: 1 });
    expect(recordOf([1])).toEqual({});
    expect(recordOf(undefined)).toEqual({});
  });

  test('filled is a non-empty string or null', () => {
    expect(filled('a')).toBe('a');
    expect(filled('')).toBeNull();
    expect(filled(3)).toBeNull();
  });

  test('str is a string or empty, never trimmed', () => {
    expect(str(' a ')).toBe(' a ');
    expect(str('')).toBe('');
    expect(str(null)).toBe('');
  });

  test('positive is a finite number above zero or null', () => {
    expect(positive(0.5)).toBe(0.5);
    for (const bad of [0, -1, Infinity, NaN, '3', null]) expect(positive(bad)).toBeNull();
  });

  test('finiteOrNull keeps zero and negatives', () => {
    expect([0, -2, 1.5].map(finiteOrNull)).toEqual([0, -2, 1.5]);
    for (const bad of [Infinity, NaN, '3', undefined]) expect(finiteOrNull(bad)).toBeNull();
  });

  test('nonNegative keeps fractions and falls back to zero', () => {
    expect([0, 1.5, -1, Infinity, '3'].map(nonNegative)).toEqual([0, 1.5, 0, 0, 0]);
  });

  test('wholeCount floors and falls back to zero', () => {
    expect([2.9, 0.4, 0, -3, NaN, '3'].map(wholeCount)).toEqual([2, 0, 0, 0, 0, 0]);
  });

  test('kept maps a list and drops what cannot be read', () => {
    expect(kept([1, 'a', 2], (value) => (typeof value === 'number' ? value * 2 : null))).toEqual([2, 4]);
    expect(kept('nope', () => 1)).toEqual([]);
  });

  test('strings and records keep only their kind, and nothing from what is not a list', () => {
    expect(strings(['a', '', 3, null])).toEqual(['a', '']);
    expect(records([{ a: 1 }, [], 'x', null])).toEqual([{ a: 1 }]);
    expect([strings('a'), records({})]).toEqual([[], []]);
  });

  test('unexpected is the one sentence for an answer Metro cannot read', () => {
    expect(unexpected().message).toBe('Metro returned an unexpected response.');
  });
});
