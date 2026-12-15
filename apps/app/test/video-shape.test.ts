import { beforeEach, describe, expect, test } from 'bun:test';
import { configurePlatform, memoryKeyValue, readItem, writeItem } from '@metro-labs/client/platform';
import { rememberVideoShape, videoShape } from '../src/lib/video-shape.ts';

const KEY = 'metro.video.shapes';

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

describe("a video's shape, kept on this device", () => {
  test('a video never shown has no shape, one shown keeps its own', () => {
    expect(videoShape('a')).toBeNull();
    rememberVideoShape('a', 9 / 16);
    rememberVideoShape('b', 16 / 9);
    expect(videoShape('a')).toBe(9 / 16);
    expect(videoShape('b')).toBe(16 / 9);
  });

  test('a size that is no shape is never kept', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) rememberVideoShape('a', bad);
    expect(videoShape('a')).toBeNull();
    expect(readItem(KEY)).toBeNull();
  });

  test('only the 200 videos shown last are kept', () => {
    for (let n = 0; n < 205; n += 1) rememberVideoShape(`v${String(n)}`, 1 + n);
    rememberVideoShape('v5', 2);
    expect(videoShape('v0')).toBeNull();
    expect(videoShape('v5')).toBe(2);
    expect(videoShape('v204')).toBe(205);
  });

  test('a broken value on the device reads as nothing kept', () => {
    for (const broken of ['{', '{"a":1}', '[["a","wide"],["b",0],[1,2],"x"]']) {
      writeItem(KEY, broken);
      expect(videoShape('a')).toBeNull();
      expect(videoShape('b')).toBeNull();
    }
    writeItem(KEY, '[["a",1.5],["b",0]]');
    expect(videoShape('a')).toBe(1.5);
  });
});
